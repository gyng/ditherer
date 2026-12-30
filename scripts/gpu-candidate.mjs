export default [
  ["N-Candidate", { algo: "KNOLL", candidates: 8, thresholdMap: "NC_BAYER_2X2" }],
  // At this mix, normalizing during the cumulative sum changes exact Bayer ties.
  ["N-Candidate", { algo: "EMA_CONSTANT", candidates: 12, colorspace: "LIQ", constantT: 0.05 }],
  ["N-Candidate", { algo: "EMA_SWEEP", candidates: 4, minT: 0, sweepTests: 4, lumaWeighted: true }],
  [
    "N-Candidate",
    {
      candidates: 16,
      thresholdMap: "NC_BAYER_8X8",
      minT: 0,
      palette: { name: "nearest", options: { levels: 2 } },
    },
  ],
  [
    "N-Candidate",
    {
      candidates: 8,
      palette: {
        _serialized: true,
        name: "User/Adaptive",
        options: {
          colors: Array.from({ length: 70 }, (_, i) => [
            (i * 67) % 256,
            (i * 139) % 256,
            (i * 113) % 256,
            255,
          ]),
        },
      },
    },
  ],
];
