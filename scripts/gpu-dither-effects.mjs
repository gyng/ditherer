const levels = (levels) => ({ _serialized: true, name: "nearest", options: { levels } });
const palette = {
  _serialized: true,
  name: "User/Adaptive",
  options: {
    colors: [
      [0, 17, 77, 255],
      [251, 190, 121, 255],
      [239, 220, 181, 255],
      [97, 130, 181, 255],
      [64, 173, 117, 255],
    ],
    colorDistanceAlgorithm: "RGB",
  },
};

export default [
  ["Dither Gradient", { angle: 270, amount: 0.65, palette: levels(5) }],
  ["Dither Gradient", { style: "DREAMY", palette }],
  ["Dither Gradient", { style: "DREAMY", angle: 125, palette: levels(256) }],
  ["Edge-aware Dither", { levels: 13, protection: 10 }],
  ["Random", { palette }],
  ["Riemersma", { errorStrength: 0 }],
  ["Riemersma", { errorStrength: 0, palette: levels(15) }],
  ["Random", { grayscale: true, palette: levels(4) }],
  ["Triangle dither", { seed: 997, animateNoise: false, palette }],
  ["Triangle dither", { seed: 0, animateNoise: false, palette: levels(7) }],
  ...["BAYER_16X16", "CROSS", "DIAMOND", "HALFTONE_DOT", "DIAGONAL"].map((pattern, i) => [
    "Threshold Map",
    { pattern, scale: i + 1, palette },
  ]),
];
