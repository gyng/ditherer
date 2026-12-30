export default [
  "Floyd-Steinberg",
  "False Floyd-Steinberg",
  "Sierra",
  "Sierra 2-row",
  "Sierra lite",
  "Atkinson",
  "Jarvis",
  "Stucki",
  "Burkes",
].flatMap((name) =>
  ["HORIZONTAL", "VERTICAL"].map((scanOrder) => [name, { serpentine: false, scanOrder }]),
);
