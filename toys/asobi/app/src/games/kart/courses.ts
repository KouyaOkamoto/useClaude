// コースの一覧（このゲームのために作った配置。ほかのゲームのコースを写したものではない）
import type { CourseDef } from "./track";

export const COURSES: CourseDef[] = [
  {
    id: "harappa",
    name: "はらっぱサーキット",
    width: 15,
    startAt: 64,
    points: [
      [-128, 102],
      [-34, 105],
      [60, 102],
      [119, 97],
      [153, 78],
      [167, 42],
      [167, 0],
      [160, -36],
      [138, -56],
      [110, -49],
      [99, -20],
      [85, 8],
      [58, 29],
      [29, 17],
      [0, 34],
      [-29, 17],
      [-49, -12],
      [-58, -44],
      [-82, -75],
      [-119, -88],
      [-158, -73],
      [-177, -31],
      [-173, 26],
      [-160, 73],
    ],
    fuel: [0.17, 0.42, 0.63, 0.86],
  },
];

export function findCourse(id: string): CourseDef {
  return COURSES.find((c) => c.id === id) ?? COURSES[0];
}
