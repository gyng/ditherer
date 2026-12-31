export const humanizeControlName = (value: string) => {
  const spaced = value
    .replace(
      /([a-z0-9])([A-Z])/g,
      (_, before: string, after: string) => `${before} ${after.toLowerCase()}`,
    )
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return spaced || value;
};

export const rowLabel = (name: string) => {
  const label = humanizeControlName(name);
  return label.charAt(0).toUpperCase() + label.slice(1);
};
