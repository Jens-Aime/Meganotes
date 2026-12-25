// Talking in a room for learning. The sound goes straight from device to device (WebRTC, always
// encrypted) and never through our server; that one only passes on the sealed notes with which
// two devices find each other. Everybody has a line to everybody, so it is for small groups.
//
// Who is talking is part of what every device says about its seat anyway. From that each one
// knows whom it needs a line to; of two, the one with the smaller number calls.
import { useSyncExternalStore } from "react";
import { getRecording } from "./audio";
import { clientId } from "./rooms";
import { hearSignals, onSpaces, sendSignal, setTalking, talkers, whereAmI, type Signal } from "./spaces";

/** Tells a device its own address on the internet, nothing else goes there. */
const ICE: RTCConfiguration = { iceServers: [{ urls: "stun:stun.cloudflare.com:3478" }] };
const MOST = 6;
/** a line that isn't up after this time is tried anew */
const PATIENCE = 20_000;
const REST = 4000;

interface Line {
  pc: RTCPeerConnection;
  audio: HTMLAudioElement;
  since: number;
  up: boolean;
}
export interface Voice {
  space: string;
  muted: boolean;
  /** people one can hear */
  with: string[];
  /** people it doesn't work with */
  without: string[];
}

let voice: Voice | null = null;
let stream: MediaStream | null = null;
let timer = 0;
const lines = new Map<string, Line>();
/** tries that failed, and when the last one did */
const tries = new Map<string, { n: number; at: number }>();
const listeners = new Set<() => void>();
export const useVoice = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => voice,
  );
export const canTalk = () => typeof RTCPeerConnection !== "undefined" && !!navigator.mediaDevices?.getUserMedia;

function show() {
  if (voice) {
    const names = (f: (client: string) => boolean) => [...new Set(talkers(voice!.space).filter((t) => f(t.client)).map((t) => t.name))];
    const next = { ...voice, with: names((c) => !!lines.get(c)?.up), without: names((c) => !lines.get(c)?.up && (tries.get(c)?.n ?? 0) >= 2) };
    if (JSON.stringify(next) === JSON.stringify(voice)) return;
    voice = next;
  }
  listeners.forEach((l) => l());
}

async function microphone() {
  try {
    return await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch (e) {
    throw new Error((e as DOMException)?.name === "NotAllowedError" ? "Meganotes darf das Mikrofon nicht benutzen. Du kannst es in den Einstellungen deines Geräts erlauben." : "Es wurde kein Mikrofon gefunden.");
  }
}

let starting = false;
export async function talk() {
  const space = whereAmI();
  if (!space || voice || starting) return;
  if (!canTalk()) throw new Error("Sprechen geht auf diesem Gerät leider nicht.");
  // the iPad gives the microphone to one at a time, and nobody is to be recorded in secret
  if (getRecording()) throw new Error("Gerade läuft eine Aufnahme. Beende sie zuerst.");
  if (talkers(space.id).length >= MOST - 1) throw new Error(`Es sprechen schon ${MOST} Leute.`);
  starting = true;
  try {
    const got = await microphone();
    // went out while the question for the microphone was open
    if (whereAmI()?.id !== space.id) return got.getTracks().forEach((t) => t.stop());
    stream = got;
  } finally {
    starting = false;
  }
  voice = { space: space.id, muted: false, with: [], without: [] };
  timer = window.setInterval(connect, 2000);
  setTalking(space.id);
  listeners.forEach((l) => l());
  connect();
}

export function hangUp() {
  if (!voice) return;
  clearInterval(timer);
  voice = null;
  [...lines.keys()].forEach(cut);
  tries.clear();
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  setTalking(null);
  listeners.forEach((l) => l());
}

export function mute(on: boolean) {
  if (!voice) return;
  voice = { ...voice, muted: on };
  stream?.getAudioTracks().forEach((t) => (t.enabled = !on));
  listeners.forEach((l) => l());
}

function cut(client: string) {
  const l = lines.get(client);
  if (!l) return;
  lines.delete(client);
  l.pc.onconnectionstatechange = l.pc.ontrack = null;
  l.pc.close();
  l.audio.srcObject = null;
}
function lost(client: string) {
  cut(client);
  tries.set(client, { n: (tries.get(client)?.n ?? 0) + 1, at: Date.now() });
  show();
}

function open(client: string) {
  cut(client);
  const pc = new RTCPeerConnection(ICE);
  const audio = new Audio();
  audio.autoplay = true;
  const l: Line = { pc, audio, since: Date.now(), up: false };
  lines.set(client, l);
  stream!.getTracks().forEach((t) => pc.addTrack(t, stream!));
  pc.ontrack = (e) => {
    audio.srcObject = e.streams[0] ?? new MediaStream([e.track]);
    void audio.play().catch(() => {});
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === "failed") return lost(client);
    l.up = pc.connectionState === "connected";
    if (l.up) tries.delete(client);
    // "disconnected" often heals by itself; if not, patience runs out
    else if (pc.connectionState === "disconnected") l.since = Date.now();
    show();
  };
  return l;
}

/** All addresses go into the one note, so there is only one to pass on; some never answer. */
const gathered = (pc: RTCPeerConnection) =>
  new Promise<void>((ok) => {
    if (pc.iceGatheringState === "complete") return ok();
    pc.addEventListener("icegatheringstatechange", () => pc.iceGatheringState === "complete" && ok());
    setTimeout(ok, 2500);
  });
async function describe(client: string, l: Line, type: Signal["type"]) {
  await l.pc.setLocalDescription();
  await gathered(l.pc);
  // hung up or begun anew in the meantime
  if (voice && lines.get(client) === l) await sendSignal(voice.space, client, type, l.pc.localDescription!.sdp);
}

/** Brings the lines in step with who is talking. */
function connect() {
  if (!voice) return;
  if (whereAmI()?.id !== voice.space) return hangUp();
  const now = Date.now();
  const there = new Set(talkers(voice.space).map((t) => t.client));
  for (const c of lines.keys()) if (!there.has(c)) cut(c);
  for (const c of tries.keys()) if (!there.has(c)) tries.delete(c);
  for (const [c, l] of lines) if (!l.up && now - l.since > PATIENCE) lost(c);
  for (const c of there) {
    if (lines.has(c) || clientId > c || now - (tries.get(c)?.at ?? 0) < REST || lines.size >= MOST - 1) continue;
    describe(c, open(c), "offer").catch(() => lost(c));
  }
  show();
}
onSpaces(connect);

hearSignals((s) => {
  if (!voice || s.space !== voice.space) return;
  const failed = () => lost(s.from);
  if (s.type === "offer") {
    if (!lines.has(s.from) && lines.size >= MOST - 1) return;
    const l = open(s.from);
    l.pc.setRemoteDescription({ type: "offer", sdp: s.sdp }).then(() => describe(s.from, l, "answer")).catch(failed);
  } else {
    const l = lines.get(s.from);
    if (l?.pc.signalingState === "have-local-offer") l.pc.setRemoteDescription({ type: "answer", sdp: s.sdp }).catch(failed);
  }
});

// the iPad takes the microphone away while the app is in the background
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || !voice || stream?.getAudioTracks().some((t) => t.readyState === "live")) return;
  void microphone().then((got) => {
    if (!voice) return got.getTracks().forEach((t) => t.stop());
    stream = got;
    const [track] = got.getAudioTracks();
    track.enabled = !voice.muted;
    for (const l of lines.values()) void l.pc.getSenders()[0]?.replaceTrack(track).catch(() => {});
  }, hangUp);
});

// for tests: how much sound has arrived
Object.assign(window, {
  __heard: async () => {
    let n = 0;
    for (const l of lines.values()) (await l.pc.getStats()).forEach((r) => r.type === "inbound-rtp" && (n += r.bytesReceived));
    return n;
  },
});
