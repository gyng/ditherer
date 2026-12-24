const channel = (hue: number, saturation: number, lightness: number, offset: number) => {
  const k = (offset + hue / 30) % 12;
  const reach = saturation * Math.min(lightness, 1 - lightness);
  return Math.round(255 * (lightness - reach * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
};

const fromHsl = (hue: number, saturation: number, lightness: number) =>
  [0, 8, 4].map((offset) => channel(((hue % 360) + 360) % 360, saturation, lightness, offset));

export const randomColor = () =>
  fromHsl(Math.random() * 360, 0.45 + Math.random() * 0.5, 0.25 + Math.random() * 0.5);

/**
 * Colors that go together and still draw a picture: they run from dark to light, and
 * their hues stay around two or three that sit apart on the wheel.
 */
export const randomPalette = (count: number) => {
  const base = Math.random() * 360;
  const spread = [120, 150, 180, 210][Math.floor(Math.random() * 4)];
  const saturation = 0.4 + Math.random() * 0.5;
  return Array.from({ length: count }, (_, index) => {
    const at = count > 1 ? index / (count - 1) : 0.5;
    const hue = base + (index % 2) * spread + (Math.random() - 0.5) * 40;
    return [...fromHsl(hue, saturation, 0.06 + at * 0.88), 255];
  });
};
