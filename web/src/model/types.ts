// Core data model. All page coordinates are in PDF points (1/72 inch).

/** id of a template in ink/templates.ts */
export type Template = string;

export type PenKind = "fountain" | "ballpoint" | "brush";

/** [x, y, pressure] in page points */
export type Point = [number, number, number];

export interface Stroke {
  id: string;
  kind: "pen" | "highlighter";
  pen?: PenKind;
  color: string;
  size: number; // nominal width in points
  points: Point[];
  /** input had no real pressure (mouse/finger): simulate it from speed */
  sim?: boolean;
  /** size of a screen pixel in points while drawing (decides how much to smooth) */
  res?: number;
  /** clean geometric shape: keep it exactly as it is */
  shape?: boolean;
  /** the inside of a closed shape is tinted in its colour */
  fill?: boolean;
  /** broken line */
  dash?: "dash" | "dot";
  /** when it was written (ms), to follow along with an audio recording */
  t?: number;
}

export interface PdfBackground {
  fileId: string;
  pageIndex: number; // 0-based
  /** it is one of the person's own templates: the next page gets the same one */
  repeat?: boolean;
  /** turned clockwise by hand, on top of what the PDF says */
  turn?: number;
}

/** A note the tutor left on the page (normalized 0..1 region). */
export interface TutorMark {
  id: string;
  kind: "error" | "hint" | "good";
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TextItem {
  id: string;
  type: "text";
  x: number;
  y: number;
  w: number;
  text: string;
  size: number; // font size in points
  color: string;
  bold?: boolean;
  align?: "center" | "right";
  /** colour of the box behind the text */
  bg?: string;
  /** where a tap leads, see jump.ts */
  link?: string;
  /** the text is a formula and is typeset, see formula.ts */
  math?: boolean;
  /** clockwise rotation around the centre, in radians */
  rot?: number;
}

export interface ImageItem {
  id: string;
  type: "image";
  x: number;
  y: number;
  w: number;
  h: number;
  fileId: string;
  rot?: number;
}

/** Covering tape for learning: tap to look underneath. */
export interface TapeItem {
  id: string;
  type: "tape";
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  open?: boolean;
  rot?: number;
}

export type PageItem = TextItem | ImageItem | TapeItem;

export interface Folder {
  id: string;
  name: string;
  createdAt: number;
  /** parent folder; null/undefined = top level */
  parentId?: string | null;
  color?: string;
}

export const FOLDER_COLORS = ["#7f95d6", "#5aa38a", "#d98b5f", "#c96f8f", "#9a82cf", "#d1b14d", "#6aa9c9", "#8a8f99"];

export interface Page {
  id: string;
  notebookId: string;
  width: number;
  height: number;
  template: Template;
  paper: string; // paper color
  pdf?: PdfBackground;
  strokes: Stroke[];
  items?: PageItem[];
  marks?: TutorMark[];
  /** bookmark with its name ("" = no name) */
  bookmark?: string;
  updatedAt: number;
}

export interface Notebook {
  id: string;
  title: string;
  cover: string; // cover color
  pageIds: string[];
  createdAt: number;
  updatedAt: number;
  folderId?: string | null;
  favorite?: boolean;
  trashedAt?: number | null;
  lastPage?: number;
  /** last time the notebook was opened (for "Zuletzt benutzt") */
  openedAt?: number;
  /** versions of it that were sent or received, see heft.ts */
  seen?: string[];
  /** made by the app out of other notebooks: a summary or exercises */
  made?: "sheet" | "tasks";
}

export interface StoredFile {
  id: string;
  name: string;
  type: string;
  data: Blob;
}

export const A4 = { width: 595.28, height: 841.89 };

export const COVER_COLORS = [
  "#2f4b7c",
  "#c0504d",
  "#3f8f6b",
  "#d9a43a",
  "#7a4f9a",
  "#3a3a3a",
  "#5aa3c8",
  "#e07a5f",
];

export const PAPER_COLORS = ["#ffffff", "#fbf7ec", "#f2f2f2", "#23262b"];

export interface SavedElement {
  id: string;
  name: string;
  createdAt: number;
  strokes: Stroke[];
  items: PageItem[];
  bbox: { x: number; y: number; w: number; h: number };
  /** not a drawing but a whole page to write on: a PDF of one page */
  sheet?: { fileId: string; width: number; height: number };
  /** a picture of a place one knows well: where things to remember are put, in order (0 to 1) */
  place?: [number, number][];
}
export type OwnPaper = SavedElement & { sheet: NonNullable<SavedElement["sheet"]> };

export interface Recording {
  id: string;
  notebookId: string;
  name: string;
  /** ms since 1970, matches Stroke.t */
  startedAt: number;
  duration: number; // ms, 0 while still recording
  type: string;
  data?: Blob;
}

/** Time spent learning, or a round of flashcards. */
export interface Session {
  id: string;
  kind: "focus" | "cards";
  at: number;
  ms: number;
  /** the planned time was reached */
  full?: boolean;
  /** number of cards answered */
  n?: number;
  /** what it was spent on */
  parts?: { folderId: string | null; notebookId: string | null; ms: number }[];
}

/** A notebook that several people work on, see rooms.ts */
export interface Room {
  /** id of the notebook */
  id: string;
  code: string;
  /** only whoever started it can end it for everybody */
  kill?: string;
  /** who this person is in the room */
  member: string;
  createdAt: number;
}

export interface PlanStep {
  id: string;
  /** YYYY-MM-DD */
  day: string;
  kind: "pages" | "cards" | "repeat" | "test";
  notebookId?: string;
  /** pages from … to, starting with 1 */
  from?: number;
  to?: number;
  done?: boolean;
}

export interface TopicCheck {
  topic: string;
  at: number;
  c: 0 | 1 | 2;
}

export interface Exam {
  id: string;
  title: string;
  /** YYYY-MM-DD */
  day: string;
  folderIds: string[];
  notebookIds: string[];
  /** what will be asked */
  topics: string;
  /** what was asked */
  asked?: string;
  /** how well each topic went whenever it was tried without looking: 0 not yet, 1 partly, 2 well */
  checks?: TopicCheck[];
  /** the shared notebook of those who are learning for it together */
  group?: string;
  plan: PlanStep[];
  createdAt: number;
}

/** Something in the timetable, every week. */
export interface Lesson {
  id: string;
  /** 1 = Monday … 7 = Sunday */
  day: number;
  /** HH:MM */
  from: string;
  to: string;
  title: string;
  room: string;
  /** the folder of the subject */
  folderId: string | null;
  color?: string;
  /** only in calendar weeks with an odd (even) number; missing: every week */
  odd?: boolean;
}

export type Scale = "schule" | "punkte" | "uni";
export interface Grade {
  id: string;
  /** the subject; the folder counts if there is one */
  title: string;
  folderId: string | null;
  scale: Scale;
  /** in the numbers of the scale: 2− is 2.3 */
  value: number;
  /** how often it counts; at university the credits */
  weight: number;
  /** what it was for, may be empty */
  name: string;
  /** YYYY-MM-DD */
  day: string;
  createdAt: number;
}

export interface Todo {
  id: string;
  title: string;
  /** YYYY-MM-DD */
  day: string | null;
  folderId: string | null;
  /** when it was ticked off */
  doneAt: number | null;
  createdAt: number;
}

export interface Card {
  id: string;
  notebookId: string;
  front: string;
  back: string;
  /** picture of a part of a page */
  image?: Blob;
  /** which side the picture is on, "front" if missing */
  imageSide?: "front" | "back";
  /** parts of the picture that stay covered until the answer is shown: x, y, w, h from 0 to 1 */
  cover?: [number, number, number, number][];
  /** something familiar the answer is tied to: signs on the first line, words below */
  hint?: string;
  createdAt: number;
  due: number;
  /** days until the next repetition */
  interval: number;
  ease: number;
  reps: number;
}

/** "heart": I like it, "help": it helped me, "stuck": I don't understand this page */
export type Said = "heart" | "help" | "stuck";

/** Who this person is for others and whom they know. All own devices share these entries. */
export type Person =
  /** the name others see */
  | { id: "me"; name: string; /** friends may see how much was learned this week */ week?: boolean; /** friends don't see when one is learning */ hidden?: boolean }
  /** an own letterbox; devices that were used before they were kept in step have one each */
  | {
      id: string;
      kind: "own";
      address: string;
      secret: string;
      since: number;
      /** the user name nobody else can have */
      handle?: string;
      /** for requests that come by user name: raw public key (base64) and private key */
      key: { pub: string; priv: JsonWebKey };
    }
  | {
      id: string;
      kind: "friend";
      address: string;
      name: string;
      handle?: string;
      /** the own address this friend knows */
      as?: string;
    }
  /** a room for learning together, see spaces.ts */
  | { id: string; kind: "space"; code: string; name: string; /** only whoever made it can close it for all */ kill?: string; /** who this person is in it */ member: string; createdAt: number }
  /** a notebook somebody shows to all friends, see feed.ts */
  | {
      id: string;
      kind: "post";
      /** address of the friend; null = one's own */
      from: string | null;
      name: string;
      title: string;
      pages: number;
      /** links to the whole notebook and to pictures of its pages */
      code: string;
      preview: string;
      at: number;
      until: number;
      /** when it arrived here */
      came?: number;
      /** flashcards that come with it */
      cards?: number;
      liked?: boolean;
      /** what was said to it, and about which page */
      said?: Said;
      about?: number;
      /** own ones only */
      notebookId?: string;
      secrets?: { code: string; secret: string }[];
    }
  /** a friend liked an own post */
  | { id: string; kind: "heart"; post: string; name: string; said?: Said; about?: number }
  /** how much a friend has learned this week */
  | { id: string; kind: "week"; from: string; week: string; ms: number; days: number; at: number }
  /** what one has promised to a few partners: so many minutes on these days (0 = Monday) */
  | { id: "pact"; kind: "pact"; min: number; days: number[]; with: string[]; /** still have to hear that it is over */ bye?: string[] }
  /** … and what a friend has promised here, with the minutes of each day of this week */
  | { id: string; kind: "theirs"; from: string; min: number; days: number[]; week: string; done: number[]; at: number }
  /** a friend took back what had this id; kept, as another own device may not have seen it yet */
  | { id: string; kind: "gone"; from: string; at: number }
  /** proves to the server that these are the devices of whoever runs Meganotes, see partner.ts */
  | { id: "owner"; kind: "owner"; key: string }
  /** asked by user name, no answer yet */
  | { id: string; kind: "asked"; handle: string; token: string; at: number };
