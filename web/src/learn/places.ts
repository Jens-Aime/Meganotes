// Familiar places to put things in. The way through them is always the same, so what lies
// there comes back in the right order.

interface Shape {
  d: string;
  fill?: string;
  stroke?: string;
  w?: number;
}
export interface Place {
  id: string;
  name: string;
  shapes: Shape[];
  /** where something can be put, in the order of the way; parts of width and height */
  spots: { x: number; y: number; name: string }[];
}
export const PLACE = { w: 800, h: 600 };

const box = (x: number, y: number, w: number, h: number, r = 0) =>
  r ? `M${x + r} ${y}h${w - 2 * r}a${r} ${r} 0 0 1 ${r} ${r}v${h - 2 * r}a${r} ${r} 0 0 1 ${-r} ${r}h${2 * r - w}a${r} ${r} 0 0 1 ${-r} ${-r}v${2 * r - h}a${r} ${r} 0 0 1 ${r} ${-r}Z` : `M${x} ${y}h${w}v${h}h${-w}Z`;
const oval = (x: number, y: number, rx: number, ry = rx) => `M${x - rx} ${y}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;
const f = (d: string, fill: string): Shape => ({ d, fill });
const l = (d: string, stroke: string, w = 4): Shape => ({ d, stroke, w });
const at = (...list: [string, number, number][]) => list.map(([name, x, y]) => ({ name, x: x / PLACE.w, y: y / PLACE.h }));

export const PLACES: Place[] = [
  {
    id: "room",
    name: "Zimmer",
    shapes: [
      f(box(0, 0, 800, 430), "#f6ecdc"),
      f(box(0, 430, 800, 170), "#e3c9a6"),
      l("M0 430H800", "#fff8ec", 10),
      l("M0 480H800M0 540H800", "#d8ba92", 2),
      // door
      f(box(36, 160, 118, 270), "#fff8ec"),
      f(box(46, 170, 98, 260), "#c98d5f"),
      f(box(60, 188, 70, 88, 4) + box(60, 296, 70, 110, 4), "#b97c4f"),
      f(oval(132, 306, 6), "#f7dc8a"),
      // shelf
      f(box(184, 96, 128, 12, 3) + box(184, 176, 128, 12, 3), "#a9744c"),
      f(box(192, 46, 16, 50), "#e4715f"),
      f(box(210, 54, 14, 42), "#5aa3c8"),
      f(box(226, 42, 18, 54), "#e8b54a"),
      f(box(270, 142, 32, 34, 4), "#7fbf8e"),
      // window
      f(box(356, 70, 176, 146, 6), "#fff"),
      f(box(366, 80, 74, 126) + box(448, 80, 74, 126), "#bfe3f5"),
      f(oval(400, 118, 16), "#ffe08a"),
      f("M366 206V178Q386 158 408 178T440 184V206ZM448 206V186Q470 160 492 180T522 176V206Z", "#9ccf9a"),
      // lamp
      l("M610 0V64", "#8a7a6a", 4),
      f("M568 104L590 62H630L652 104Z", "#f2b84b"),
      f(oval(610, 106, 16, 9), "#fff3c4"),
      // bed
      f(box(196, 290, 18, 190, 6), "#a9744c"),
      f(box(452, 352, 14, 128, 6), "#a9744c"),
      f(box(210, 366, 246, 84, 8), "#fdfdfd"),
      f(box(222, 338, 72, 40, 14), "#dfe9f7"),
      f("M286 366H452V450H286Q300 408 286 366Z", "#7a9be0"),
      l("M320 380V446M360 370V446M400 370V446", "#93b0ea", 6),
      // desk
      f(box(540, 316, 236, 16, 4), "#a9744c"),
      f(box(552, 332, 14, 132) + box(750, 332, 14, 132), "#94623e"),
      f(box(676, 332, 74, 60), "#b97c4f"),
      f(oval(713, 362, 5), "#f7dc8a"),
      // chair
      f(box(586, 372, 72, 12, 5), "#5aa08a"),
      f(box(590, 384, 8, 92) + box(646, 384, 8, 92), "#437e6c"),
      // carpet, box, plant
      f(oval(420, 540, 150, 38), "#f0a7a0"),
      l(oval(420, 540, 122, 28), "#f9d3cd", 6),
      f(box(54, 486, 126, 82, 6), "#e8b54a"),
      f(box(46, 474, 142, 22, 5), "#d59d34"),
      f("M702 520H772L762 588H712Z", "#d9805a"),
      f("M736 524Q690 500 694 446Q732 462 738 520Q740 452 780 436Q786 494 738 524Z", "#5fae74"),
    ],
    spots: at(["Tür", 95, 250], ["Regal", 248, 144], ["Bett", 350, 356], ["Fenster", 444, 146], ["Lampe", 610, 98], ["Tisch", 610, 288], ["Schublade", 713, 362], ["Pflanze", 737, 480], ["Teppich", 420, 536], ["Kiste", 117, 510]),
  },
  {
    id: "kitchen",
    name: "Küche",
    shapes: [
      f(box(0, 0, 800, 440), "#e6f1ee"),
      f(box(0, 440, 800, 160), "#d9d3c8"),
      l("M0 520H800M120 440L60 600M300 440L270 600M500 440L510 600M690 440L740 600", "#c9c2b5", 2),
      // fridge
      f(box(30, 120, 132, 330, 14), "#f9fbfc"),
      l("M30 236H162", "#d2dade", 4),
      l("M52 160V210M52 262V340", "#b9c4ca", 7),
      // cupboards
      f(box(196, 60, 150, 104, 6), "#7fb5a6"),
      l("M271 60V164", "#6aa292", 4),
      f(oval(260, 142, 4) + oval(282, 142, 4), "#f3f7f6"),
      // clock
      f(oval(400, 100, 34), "#fff"),
      l(oval(400, 100, 34), "#d3785a", 7),
      l("M400 100V78M400 100L416 108", "#4a4a50", 5),
      // window
      f(box(470, 54, 150, 134, 6), "#fff"),
      f(box(480, 64, 130, 114), "#bfe3f5"),
      f("M480 178V150Q512 124 546 148T610 142V178Z", "#9ccf9a"),
      l("M545 64V178", "#fff", 6),
      // counter with stove and sink
      f(box(180, 290, 470, 16, 4), "#8c6f58"),
      f(box(190, 306, 450, 144), "#8fc3b4"),
      l("M340 306V450M490 306V450", "#7ab09f", 4),
      f(box(204, 328, 122, 100, 6), "#4d5359"),
      f(box(218, 356, 94, 56, 4), "#f2b84b"),
      f(oval(222, 340, 5) + oval(242, 340, 5) + oval(262, 340, 5), "#e9edef"),
      f(box(222, 240, 88, 50, 8), "#d85f56"),
      l("M212 256H222M310 256H320", "#8f3e38", 8),
      f(box(216, 232, 100, 10, 5), "#b94b43"),
      f(box(506, 282, 104, 14, 6), "#c4cdd2"),
      l("M558 286V244Q558 226 578 226Q592 226 592 242", "#9aa6ad", 8),
      // bin
      f("M684 350H766L756 450H694Z", "#6d7f8c"),
      f(box(676, 336, 98, 16, 6), "#566673"),
      // table with a bowl, chair
      f(oval(400, 500, 150, 24), "#c98d5f"),
      f(box(392, 508, 18, 80), "#a9744c"),
      f("M340 470H440Q434 498 390 498Q346 498 340 470Z", "#fff"),
      f(oval(368, 462, 15), "#e4715f"),
      f(oval(394, 456, 16), "#9ccf6a"),
      f(oval(418, 463, 14), "#f2b84b"),
      f(box(604, 470, 76, 12, 5), "#d3785a"),
      f(box(668, 392, 12, 190, 4) + box(608, 482, 10, 100, 4), "#b9603f"),
    ],
    spots: at(["Kühlschrank", 100, 180], ["Schrank", 271, 104], ["Topf", 266, 250], ["Backofen", 265, 384], ["Uhr", 400, 100], ["Fenster", 545, 112], ["Spüle", 548, 268], ["Mülleimer", 725, 396], ["Stuhl", 634, 446], ["Tisch", 390, 460]),
  },
  {
    id: "way",
    name: "Schulweg",
    shapes: [
      f(box(0, 0, 800, 600), "#cfe9bf"),
      f(box(0, 0, 800, 96), "#c6e6f6"),
      f("M0 96Q120 60 260 90T540 84T800 92V130H0Z", "#a9d69a"),
      // the way
      l("M96 520V430Q96 380 150 380H610Q690 380 690 320T610 250H230Q150 250 150 200T240 150H640", "#eadfc8", 46),
      l("M96 560V430Q96 380 150 380H610Q690 380 690 320T610 250H230Q150 250 150 200T240 150H640", "#fffaf0", 4),
      // home
      f(box(24, 440, 40, 90) + box(24, 440, 128, 26), "#f3d9a4"),
      f(box(20, 450, 140, 110), "#f8e6bf"),
      f("M8 454L90 384L172 454Z", "#d3685a"),
      f(box(70, 496, 40, 64, 4), "#a9744c"),
      f(box(30, 480, 28, 28) + box(122, 480, 28, 28), "#9fd0e8"),
      // mailbox
      f(box(214, 420, 10, 70), "#7a6a58"),
      f(box(190, 396, 60, 42, 8), "#f2c230"),
      l("M202 410H238", "#a87f0c", 5),
      // tree
      f(box(316, 440, 16, 70), "#94623e"),
      f(oval(324, 420, 46) + oval(296, 440, 30) + oval(352, 440, 30), "#5fae74"),
      // crossing
      f(box(434, 354, 14, 52) + box(456, 354, 14, 52) + box(478, 354, 14, 52) + box(500, 354, 14, 52), "#fff"),
      // traffic light
      f(box(577, 440, 8, 96), "#5c6570"),
      f(box(562, 402, 38, 82, 8), "#3f474f"),
      f(oval(581, 418, 9), "#e4715f"),
      f(oval(581, 442, 9), "#e8b54a"),
      f(oval(581, 466, 9), "#6cc07c"),
      // bus stop
      f(box(742, 330, 8, 126), "#5c6570"),
      f(oval(746, 324, 28), "#3f8f6b"),
      l("M737 312V336M737 324H755M755 312V336", "#f7e06a", 5),
      // bridge over the stream
      l("M560 180Q530 250 566 320", "#8ec9ea", 34),
      l("M506 254Q556 214 608 254", "#b97c4f", 16),
      l("M520 236V214M556 224V200M592 236V214M516 214Q556 188 596 214", "#94623e", 6),
      // bakery
      f(box(316, 190, 110, 48), "#f8e6bf"),
      f(box(316, 176, 110, 18), "#e4715f"),
      f(box(338, 176, 22, 18) + box(382, 176, 22, 18), "#fff"),
      f(box(328, 202, 50, 26, 3), "#9fd0e8"),
      f(box(390, 202, 24, 36, 3), "#a9744c"),
      // bikes
      l(oval(70, 214, 20) + oval(120, 214, 20) + "M70 214L88 184H110L120 214M88 184L98 214L110 184M84 178H92M110 184L106 174H116", "#4b6fb5", 5),
      // school
      f(box(640, 90, 140, 92), "#f3b27a"),
      f("M628 92L710 44L792 92Z", "#a5553f"),
      f(oval(710, 76, 11), "#fff"),
      f(box(696, 140, 30, 42, 3), "#7a4a34"),
      f(box(654, 106, 26, 24) + box(742, 106, 26, 24) + box(654, 146, 26, 24) + box(742, 146, 26, 24), "#9fd0e8"),
    ],
    spots: at(["Haustür", 90, 500], ["Briefkasten", 220, 416], ["Baum", 324, 426], ["Zebrastreifen", 474, 380], ["Ampel", 581, 442], ["Haltestelle", 746, 324], ["Brücke", 557, 240], ["Bäckerei", 371, 206], ["Fahrräder", 95, 204], ["Schule", 710, 120]),
  },
  {
    id: "body",
    name: "Körper",
    shapes: [
      f(box(0, 0, 800, 600), "#fdf1e3"),
      f(oval(400, 580, 220, 22), "#f0dcc2"),
      // arms, legs
      l("M330 250Q262 290 236 372", "#f6c79e", 34),
      l("M470 250Q548 262 588 190", "#f6c79e", 34),
      l("M372 420V534M428 420V534", "#4b6fb5", 44),
      f(oval(232, 384, 21) + oval(594, 180, 21), "#f6c79e"),
      f("M340 560Q340 540 372 540H394V566H340ZM460 560Q460 540 428 540H406V566H460Z", "#d85f56"),
      // body
      f(box(384, 196, 32, 40), "#f6c79e"),
      f("M340 226H460Q480 228 486 262L462 284V404H338V284L314 262Q320 228 340 226Z", "#5aa08a"),
      f(box(338, 392, 124, 52, 8), "#4b6fb5"),
      f(box(428, 404, 26, 28, 5), "#3a5a99"),
      // head
      f(oval(400, 128, 70, 74), "#f9d3ae"),
      f(oval(330, 132, 12, 16) + oval(470, 132, 12, 16), "#f6c79e"),
      f("M328 122Q318 44 400 42Q482 44 472 122Q456 84 424 84Q400 100 364 88Q340 92 328 122Z", "#7a4a34"),
      f(oval(374, 126, 7, 9) + oval(426, 126, 7, 9), "#3a2f3f"),
      l("M400 132Q392 150 402 150", "#d99a6e", 4),
      l("M378 168Q400 186 422 168", "#c0504d", 6),
      f(oval(356, 154, 10, 7) + oval(444, 154, 10, 7), "rgba(255,110,110,0.35)"),
    ],
    spots: at(["Haare", 400, 58], ["Nase", 400, 122], ["Mund", 400, 176], ["Schulter", 480, 246], ["Hand oben", 594, 170], ["Bauch", 400, 320], ["Ellbogen", 268, 300], ["Hand unten", 230, 390], ["Knie", 372, 478], ["Fuß", 440, 552]),
  },
];

export function drawPlace(ctx: CanvasRenderingContext2D, place: Place, k: number) {
  ctx.save();
  ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.lineCap = ctx.lineJoin = "round";
  for (const s of place.shapes) {
    const p = new Path2D(s.d);
    if (s.fill) {
      ctx.fillStyle = s.fill;
      ctx.fill(p);
    }
    if (s.stroke) {
      ctx.strokeStyle = s.stroke;
      ctx.lineWidth = s.w!;
      ctx.stroke(p);
    }
  }
  ctx.restore();
}
