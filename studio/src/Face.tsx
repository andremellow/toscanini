import type { ReactNode } from "react";
import { LOGOS } from "./logos";
import { COLORS } from "./model";

// Drawn on a 26 by 26 grid with two tones: `body` is the tile, `ink` is everything on it.
// `fill` is solid (hair, beard), `line` is a stroke, `cut` is a stroke in the tile's tone on top of the solid part.
type Drawing = { label: string; line?: string; fill?: string; cut?: string };
const EYES = "M9.5 12.5V13.5M16.5 12.5V13.5", SMILE = "M10.5 17.5Q13 19.2 15.5 17.5";

export const BOTS: Record<string, Drawing> = {
  plain: { label: "Plain", line: "M9.5 12V13.5M16.5 12V13.5M11 17H15" },
  calm: { label: "Calm", line: "M9 11V12.5M17 11V12.5M9.5 17H16.5" },
  smile: { label: "Happy", line: "M7.5 12.5Q9 10 10.5 12.5M15.5 12.5Q17 10 18.5 12.5M10.5 16.5Q13 18.5 15.5 16.5" },
  wink: { label: "Winking", line: "M7.5 11.5H10.5M15.5 11.5H18.5M10.5 16Q13 18 15.5 16" },
  glasses: { label: "Round glasses", line: "M6.5 13A2.7 2.7 0 1 0 11.9 13A2.7 2.7 0 1 0 6.5 13M14.1 13A2.7 2.7 0 1 0 19.5 13A2.7 2.7 0 1 0 14.1 13M12 12.5H14" },
  beard: { label: "Beard", line: "M9.5 8.5V9.5M16.5 8.5V9.5", fill: "M4.5 12Q8.5 14.5 13 13Q17.5 14.5 21.5 12Q21.5 21.5 13 21.5Q4.5 21.5 4.5 12Z", cut: "M11 17.3H15" },
  moustache: { label: "Moustache", line: "M9.5 9V10.5M16.5 9V10.5", fill: "M13 15.2Q9.5 12.6 6 17.3Q10 19.3 13 17Q16 19.3 20 17.3Q16.5 12.6 13 15.2Z" },
  short: { label: "Short hair", line: `${EYES}${SMILE}`, fill: "M4 10.5Q3.5 4.5 13 4.5Q22.5 4.5 22 10.5Q17.5 10.5 16 7.8Q11.5 10.8 4 10.5Z" },
  long: { label: "Long hair", line: `M10.5 13V14M15.5 13V14M11.2 17.5Q13 18.8 14.8 17.5`, fill: "M3.5 19.5V11Q3.5 4.5 13 4.5Q22.5 4.5 22.5 11V19.5Q20 21.5 18.8 19V11.5Q14.5 11 12.5 8.3Q10.8 11 7.2 11.5V19Q6 21.5 3.5 19.5Z" },
  bun: { label: "Hair in a bun", line: `M9.5 13.8V14.8M16.5 13.8V14.8M10.8 18.3Q13 19.8 15.2 18.3`, fill: "M10.3 5.8A2.7 2.7 0 1 1 15.7 5.8A2.7 2.7 0 1 1 10.3 5.8M4.5 12.3Q5 7.3 13 7.3Q21 7.3 21.5 12.3Q16.5 12.3 13 10.3Q9.5 12.3 4.5 12.3Z" },
  curls: { label: "Curly hair", line: `M9.5 13.5V14.5M16.5 13.5V14.5M10.8 18Q13 19.5 15.2 18`, fill: "M3.5 11A2.8 2.8 0 1 1 6.2 7.7A3 3 0 0 1 11 5.5A3 3 0 0 1 15.5 5.5A3 3 0 0 1 20 7.7A2.8 2.8 0 1 1 22.3 12.3Q19.5 12.3 19 10.3Q17 11.5 15.2 9.9Q13 11.5 10.8 9.9Q9 11.5 7 10.3Q6.5 12.3 3.8 12.3Z" },
  pigtails: { label: "Pigtails", line: `M10 13.5V14.5M16 13.5V14.5M11 18Q13 19.5 15 18`, fill: "M6.5 11Q6.5 5 13 5Q19.5 5 19.5 11Q15 11 13 8.5Q11 11 6.5 11ZM2.8 14.5A2.3 2.8 0 1 1 7.4 14.5A2.3 2.8 0 1 1 2.8 14.5M18.6 14.5A2.3 2.8 0 1 1 23.2 14.5A2.3 2.8 0 1 1 18.6 14.5" },
  mohawk: { label: "Mohawk", line: "M7.5 13.5H10.5M15.5 13.5H18.5M11 18H15", fill: "M10.3 10.5L9.5 5L11.8 6.5L13 3.5L14.2 6.5L16.5 5L15.7 10.5Q13 11.5 10.3 10.5Z" },
  cap: { label: "Cap", line: `${EYES}${SMILE}`.replaceAll("12.5V13.5", "13.2V14.2"), fill: "M5.5 10Q5.5 4.5 12.5 4.5Q18.5 4.5 19 8.3H22.5Q23 10.5 21 10.5H5.5Z" },
  headphones: { label: "Headphones", line: "M5.5 13V12Q5.5 5.5 13 5.5Q20.5 5.5 20.5 12V13M10.5 12.5V13.5M15.5 12.5V13.5M11 17Q13 18.5 15 17", fill: "M3.5 13.5Q3.5 12 5 12H7V18H5Q3.5 18 3.5 16.5ZM22.5 13.5Q22.5 12 21 12H19V18H21Q22.5 18 22.5 16.5Z" },
  shades: { label: "Sunglasses", line: "M4.5 11H21.5M11 17.5Q13.5 18.5 15.5 16.8", fill: "M6 11H12V12.5Q12 15 9 15Q6 15 6 12.5ZM14 11H20V12.5Q20 15 17 15Q14 15 14 12.5Z" },
  robot: { label: "Robot", line: "M13 5V8M8.5 17.8H17.5M11.5 16.5V19M14.5 16.5V19", fill: "M11.5 5A1.5 1.5 0 1 1 14.5 5A1.5 1.5 0 1 1 11.5 5M7 9.5H11V13.5H7ZM15 9.5H19V13.5H15Z" },
  cat: { label: "Cat", line: "M9.5 12.5V13.5M16.5 12.5V13.5M10.5 17Q11.8 18.5 13 17Q14.2 18.5 15.5 17M4 15H6.5M19.5 15H22", fill: "M5 10.5V4.5L10.5 8ZM21 10.5V4.5L15.5 8Z" },
};
export const SYMBOLS: Record<string, Drawing> = {
  prompt: { label: "Prompt", line: "M8 10L11 13L8 16M14 16H18" },
  code: { label: "Code", line: "M10 9L6.5 13L10 17M16 9L19.5 13L16 17" },
  peak: { label: "Peak", line: "M8 16L13 9L18 16M10 16H16" },
  target: { label: "Target", line: "M9 13A4 4 0 1 0 17 13A4 4 0 1 0 9 13M13 6.5V10M13 16V19.5M6.5 13H10M16 13H19.5" },
  check: { label: "Check", line: "M7.5 13L10 15.5L14 10.5M17.5 12V14" },
  lens: { label: "Magnifier", line: "M8 12A3.5 3.5 0 1 0 15 12A3.5 3.5 0 1 0 8 12M14.5 15L18 18" },
  path: { label: "Path", line: "M7.5 17Q8 9 13 13T18.5 9" },
  phone: { label: "Phone", line: "M10.5 7H15.5V19H10.5ZM12.5 16.5H13.5" },
  shield: { label: "Shield", line: "M13 6.5L18.5 8.5V13Q18.5 17.5 13 19.5Q7.5 17.5 7.5 13V8.5ZM10.5 13L12.5 15L15.8 11" },
  bug: { label: "Bug", line: "M9.5 12.5A3.5 3.5 0 0 1 16.5 12.5V15A3.5 3.5 0 0 1 9.5 15ZM11 9L9.5 7M15 9L16.5 7M9.5 13.5H6.5M16.5 13.5H19.5M10 17L7.5 18.5M16 17L18.5 18.5" },
  database: { label: "Database", line: "M7.5 9A5.5 2.3 0 1 0 18.5 9A5.5 2.3 0 1 0 7.5 9V17Q7.5 19.3 13 19.3Q18.5 19.3 18.5 17V9M7.5 13Q7.5 15.3 13 15.3Q18.5 15.3 18.5 13" },
  bolt: { label: "Bolt", line: "M14 6.5L8.5 14H13L12 19.5L17.5 12H13Z" },
  pen: { label: "Pen", line: "M8 18L8.8 14.5L16 7.3L18.7 10L11.5 17.2ZM14 9.3L16.7 12" },
  book: { label: "Book", line: "M13 8.5Q10.5 7 7 7.5V17.5Q10.5 17 13 18.5Q15.5 17 19 17.5V7.5Q15.5 7 13 8.5ZM13 8.5V18.5" },
  eye: { label: "Eye", line: "M6 13Q9 8.5 13 8.5Q17 8.5 20 13Q17 17.5 13 17.5Q9 17.5 6 13ZM11.5 13A1.5 1.5 0 1 0 14.5 13A1.5 1.5 0 1 0 11.5 13" },
  star: { label: "Star", line: "M13 6.8L14.9 10.9L19.3 11.4L16 14.4L16.9 18.8L13 16.6L9.1 18.8L10 14.4L6.7 11.4L11.1 10.9Z" },
};

/** Without a color, a logo has its own. `ink` is for a light color, where white would not be seen. */
export function Face({ face, color: given, size = 28, inverted = false, ink: dark }: { face: string; color?: string; size?: number; inverted?: boolean; ink?: string }) {
  const logo = LOGOS[face], color = given ?? logo?.color ?? "#5B6472";
  const { line, fill, cut } = BOTS[face] ?? SYMBOLS[face] ?? BOTS.plain;
  const [body, ink] = inverted ? ["#fff", color] : [color, dark ?? "#fff"];
  const width = inverted ? 1.7 : fill ? 1.8 : 2;
  const stroke = (tone: string): React.SVGProps<SVGPathElement> => ({ stroke: tone, strokeWidth: width, strokeLinecap: "round", strokeLinejoin: "round" });
  return (
    <svg className="face" width={size} height={size} viewBox="0 0 26 26" fill="none" aria-hidden="true">
      <rect x="1" y="2" width="24" height="22" rx="8" fill={body} />
      {logo ? <path d={logo.path} fill={ink} transform="translate(6 6) scale(0.5833)" /> : <>{fill && <path d={fill} fill={ink} />}{line && <path d={line} {...stroke(ink)} />}{cut && <path d={cut} {...stroke(body)} />}</>}
    </svg>
  );
}

const Group = ({ title, children }: { title: string; children: ReactNode }) => <><h3>{title}</h3><div className="faces-grid" role="group" aria-label={title}>{children}</div></>;
export function FacePicker({ face, color, onChange }: { face: string; color: string; onChange: (patch: { face?: string; color?: string }) => void }) {
  const options = (drawings: Record<string, Drawing>) => Object.entries(drawings).map(([id, { label }]) => <button key={id} type="button" aria-label={label} title={label} aria-pressed={id === face} onClick={() => onChange({ face: id })}><Face face={id} color={color} size={44} /></button>);
  return (
    <>
      <Group title="Bots">{options(BOTS)}</Group>
      <Group title="Technologies">{Object.entries(LOGOS).map(([id, logo]) => <button key={id} type="button" aria-label={logo.label} title={logo.label} aria-pressed={id === face} onClick={() => onChange({ face: id, color: logo.color })}><Face face={id} size={44} /></button>)}</Group>
      <Group title="Icons">{options(SYMBOLS)}</Group>
      <Group title="Color">{[...new Set(["#1A1A1A", ...COLORS, color])].map((id) => <button key={id} type="button" aria-label={`Color ${id}`} aria-pressed={id === color} onClick={() => onChange({ color: id })}><span className="swatch" style={{ background: id }} /></button>)}</Group>
    </>
  );
}
