/** Unitless gaps use pixels, just like numeric translation font sizes. */
export function translationGapCss(value: string | number | undefined): string | undefined {
  if (typeof value === "number") {
    return value >= 0 && value <= 64 ? `${value}px` : undefined;
  }
  const match = /^(\d+(?:\.\d+)?|\.\d+)(px|em|rem)?$/i.exec(value?.trim() ?? "");
  if (!match) return undefined;
  const unit = match[2]?.toLowerCase() ?? "px";
  const max = unit === "px" ? 64 : 4;
  return Number(match[1]) <= max ? match[1] + unit : undefined;
}
