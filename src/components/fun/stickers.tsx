import type { ReactNode, SVGProps } from "react";

/*
 * Fairmark stickers: hand-built spot illustrations in the joy palette.
 * Rounded shapes, flat fills, one ink outline (Duolingo-style shape language, no greys).
 * Colours come from CSS variables, so every sticker follows the light/dark theme.
 */

type StickerProps = { className?: string; title?: string } & Omit<SVGProps<SVGSVGElement>, "children">;

const LINE = "var(--sticker-line)";
const line = { stroke: LINE, strokeWidth: 3, strokeLinejoin: "round" as const, strokeLinecap: "round" as const };

function Frame({ title, className, children, ...rest }: StickerProps & { children: ReactNode }) {
  return <svg viewBox="0 0 120 120" className={className} role={title ? "img" : undefined} aria-hidden={title ? undefined : true} {...rest}>
    {title && <title>{title}</title>}{children}</svg>;
}

/** Four-point sparkle. */
export function sparkle(cx: number, cy: number, r: number) {
  return `M${cx} ${cy - r}Q${cx} ${cy} ${cx + r} ${cy}Q${cx} ${cy} ${cx} ${cy + r}Q${cx} ${cy} ${cx - r} ${cy}Q${cx} ${cy} ${cx} ${cy - r}Z`;
}

/** Five-point star. */
function star(cx: number, cy: number, outer: number, inner: number) {
  const points = Array.from({ length: 10 }, (_, i) => {
    const radius = i % 2 ? inner : outer;
    const angle = (Math.PI / 5) * i - Math.PI / 2;
    return `${(cx + radius * Math.cos(angle)).toFixed(1)} ${(cy + radius * Math.sin(angle)).toFixed(1)}`;
  });
  return `M${points.join("L")}Z`;
}

function Sparkles({ items }: { items: Array<[number, number, number, string]> }) {
  return <>{items.map(([x, y, r, fill]) => <path key={`${x}-${y}`} d={sparkle(x, y, r)} fill={fill} stroke={LINE} strokeWidth={2} strokeLinejoin="round" />)}</>;
}

export function TrophySticker(props: StickerProps) {
  return <Frame {...props}>
    <circle cx="60" cy="62" r="50" fill="var(--sun-soft)" />
    <path d="M38 36H27a11 11 0 0 0 0 22h11" fill="none" {...line} strokeWidth={4} />
    <path d="M82 36h11a11 11 0 0 1 0 22H82" fill="none" {...line} strokeWidth={4} />
    <path d="M36 26h48v24a24 24 0 0 1-48 0z" fill="var(--sun)" {...line} />
    <path d="M44 33v15a15 15 0 0 0 6 12" fill="none" stroke="#fff" strokeWidth={4} strokeLinecap="round" opacity={0.75} />
    <path d={star(62, 46, 9, 4)} fill="#fff" {...line} strokeWidth={2} />
    <path d="M53 74h14v11H53z" fill="var(--sun)" {...line} />
    <rect x="38" y="84" width="44" height="15" rx="5" fill="var(--coral)" {...line} />
    <rect x="50" y="89" width="20" height="5" rx="2.5" fill="#fff" opacity={0.85} />
    <Sparkles items={[[18, 30, 9, "var(--pink)"], [101, 22, 7, "var(--sky)"], [104, 80, 6, "var(--mint)"]]} />
  </Frame>;
}

export function RocketSticker(props: StickerProps) {
  return <Frame {...props}>
    <circle cx="60" cy="60" r="50" fill="var(--sky-soft)" />
    <path d="M30 98 18 110M40 104l-6 10M24 88l-12 4" fill="none" stroke="var(--coral)" strokeWidth={5} strokeLinecap="round" />
    <g transform="rotate(40 60 60)">
      <path d="M52 86c0 11 8 20 8 20s8-9 8-20z" fill="var(--sun)" {...line} />
      <path d="M42 64 29 79v8h13zM78 64l13 15v8H78z" fill="var(--coral)" {...line} />
      <path d="M60 12c15 12 19 33 19 50v20H41V62c0-17 4-38 19-50z" fill="#fff" {...line} />
      <path d="M48 82h24l-3 7H51z" fill="var(--lilac)" {...line} />
      <circle cx="60" cy="48" r="9" fill="var(--sky)" {...line} />
      <circle cx="57" cy="45" r="2.6" fill="#fff" />
      <path d="M50 24c3-4 6-7 10-10" fill="none" stroke="var(--pink)" strokeWidth={4} strokeLinecap="round" />
    </g>
    <Sparkles items={[[20, 28, 8, "var(--sun)"], [98, 92, 7, "var(--pink)"], [104, 30, 5, "var(--mint)"]]} />
  </Frame>;
}

export function SproutSticker(props: StickerProps) {
  return <Frame {...props}>
    <circle cx="60" cy="62" r="50" fill="var(--mint-soft)" />
    <path d="M60 66V40" fill="none" {...line} strokeWidth={4} />
    <path d="M59 50C55 35 40 30 30 35c2 14 16 21 29 15z" fill="var(--mint)" {...line} />
    <path d="M61 42c4-16 20-22 31-17-2 15-17 22-31 17z" fill="var(--mint)" {...line} />
    <path d="M38 38c6 2 12 6 18 10M84 28c-6 3-12 7-20 12" fill="none" stroke={LINE} strokeWidth={1.8} strokeLinecap="round" opacity={0.6} />
    <path d="M37 72h46l-7 30H44z" fill="var(--coral)" {...line} />
    <rect x="32" y="62" width="56" height="13" rx="5" fill="var(--coral)" {...line} />
    <path d="M47 84h26" stroke="#fff" strokeWidth={3} strokeLinecap="round" opacity={0.6} />
    <Sparkles items={[[22, 80, 7, "var(--sun)"], [100, 60, 8, "var(--sun)"], [96, 98, 5, "var(--pink)"]]} />
  </Frame>;
}

export function MountainSticker(props: StickerProps) {
  return <Frame {...props}>
    <circle cx="60" cy="60" r="50" fill="var(--sky-soft)" />
    <circle cx="88" cy="36" r="12" fill="var(--sun)" {...line} />
    <path d="M12 98 48 46l20 26 12-12 30 38z" fill="var(--lilac)" {...line} />
    <path d="M24 98 62 50l38 48z" fill="var(--sky)" {...line} />
    <path d="M62 50 53 61l6 3 3-4 4 5 6-3z" fill="#fff" {...line} strokeWidth={2.2} />
    <path d="M34 98c10-6 15-12 22-18s9-12 5-22" fill="none" stroke="#fff" strokeWidth={3} strokeDasharray="1 7" strokeLinecap="round" />
    <path d="M62 50V30" fill="none" {...line} />
    <path d="M62 30h16l-5 5 5 5H62z" fill="var(--coral)" {...line} />
    <circle cx="38" cy="90" r="5" fill="var(--pink)" {...line} strokeWidth={2.2} />
    <Sparkles items={[[22, 34, 7, "var(--sun)"], [104, 66, 5, "var(--pink)"]]} />
  </Frame>;
}

export function PlaneSticker(props: StickerProps) {
  return <Frame {...props}>
    <circle cx="60" cy="60" r="50" fill="var(--pink-soft)" />
    <path d="M14 96c16 6 30-2 26-13s-18-4-11 6 24 7 36-4" fill="none" stroke={LINE} strokeWidth={2.6} strokeDasharray="5 6" strokeLinecap="round" />
    <path d="M106 20 40 56l30 12z" fill="#fff" {...line} />
    <path d="M106 20 70 68l10 28z" fill="var(--sky-soft)" {...line} />
    <path d="M70 68l-4 18 14-10" fill="var(--sky)" {...line} />
    <Sparkles items={[[30, 26, 8, "var(--sun)"], [96, 96, 7, "var(--mint)"], [22, 58, 5, "var(--coral)"]]} />
  </Frame>;
}

export function HourglassSticker(props: StickerProps) {
  return <Frame {...props}>
    <circle cx="60" cy="60" r="50" fill="var(--sun-soft)" />
    <path d="M40 28h40c0 17-14 22-14 32s14 15 14 32H40c0-17 14-22 14-32S40 45 40 28z" fill="#fff" {...line} />
    <path d="M47 36h26c-2 8-9 12-13 16-4-4-11-8-13-16z" fill="var(--sun)" />
    <path d="M45 88c4-9 11-13 15-13s11 4 15 13z" fill="var(--sun)" />
    <path d="M60 54v18" stroke="var(--sun-ink)" strokeWidth={2.4} strokeDasharray="2 4" strokeLinecap="round" />
    <rect x="32" y="18" width="56" height="11" rx="5" fill="var(--coral)" {...line} />
    <rect x="32" y="91" width="56" height="11" rx="5" fill="var(--coral)" {...line} />
    <Sparkles items={[[20, 40, 7, "var(--sky)"], [100, 76, 7, "var(--pink)"]]} />
  </Frame>;
}

export function BackpackSticker(props: StickerProps) {
  return <Frame {...props}>
    <path d="M48 34v-6a12 12 0 0 1 24 0v6" fill="none" {...line} strokeWidth={4} />
    <rect x="26" y="32" width="68" height="74" rx="20" fill="var(--sky)" {...line} />
    <path d="M26 54c14 8 54 8 68 0" fill="none" {...line} />
    <rect x="38" y="66" width="44" height="28" rx="9" fill="var(--sun)" {...line} />
    <path d="M44 74h32" fill="none" {...line} strokeWidth={2.4} />
    <path d={star(60, 85, 6.5, 3)} fill="var(--pink)" {...line} strokeWidth={1.8} />
    <rect x="86" y="18" width="10" height="40" rx="3" transform="rotate(18 91 38)" fill="var(--coral)" {...line} />
    <path d="M30 42c3-4 7-6 11-7" fill="none" stroke="#fff" strokeWidth={3.5} strokeLinecap="round" opacity={0.7} />
  </Frame>;
}

export function ClipboardSticker(props: StickerProps) {
  return <Frame {...props}>
    <rect x="24" y="22" width="66" height="88" rx="12" fill="var(--coral)" {...line} />
    <rect x="32" y="32" width="50" height="70" rx="5" fill="#fff" {...line} strokeWidth={2.5} />
    <rect x="43" y="14" width="28" height="16" rx="6" fill="var(--sun)" {...line} />
    {[48, 64, 80].map((y, i) => <g key={y}>
      <rect x="38" y={y - 6} width="12" height="12" rx="3" fill={i < 2 ? "var(--mint)" : "#fff"} {...line} strokeWidth={2} />
      {i < 2 && <path d={`M40.5 ${y}l2.5 2.5 4.5-5`} fill="none" stroke={LINE} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />}
      <path d={`M55 ${y}h20`} stroke={LINE} strokeWidth={2.4} strokeLinecap="round" opacity={0.55} />
    </g>)}
    <g transform="rotate(35 98 70)">
      <rect x="92" y="40" width="12" height="46" rx="3" fill="var(--lilac)" {...line} />
      <path d="M92 86h12l-6 11z" fill="var(--sun-soft)" {...line} />
    </g>
  </Frame>;
}

export function ShieldSticker(props: StickerProps) {
  return <Frame {...props}>
    <path d="M60 12 98 25v31c0 25-16 42-38 52C38 98 22 81 22 56V25z" fill="var(--lilac)" {...line} />
    <path d="M60 22 88 32v24c0 19-11 32-28 41z" fill="#fff" opacity={0.22} />
    <path d="M42 58l12 12 24-26" fill="none" stroke={LINE} strokeWidth={12} strokeLinecap="round" strokeLinejoin="round" />
    <path d="M42 58l12 12 24-26" fill="none" stroke="#fff" strokeWidth={6} strokeLinecap="round" strokeLinejoin="round" />
    <Sparkles items={[[104, 22, 8, "var(--sun)"], [14, 88, 6, "var(--pink)"]]} />
  </Frame>;
}

/** Hand-drawn wavy underline / divider. */
export function Squiggle({ className, color = "currentColor" }: { className?: string; color?: string }) {
  return <svg viewBox="0 0 120 20" className={className} aria-hidden="true" fill="none">
    <path d="M3 12c9-12 17 8 26-2s17 8 26-2 17 8 26-2 17 8 26-2 6 3 10 0" stroke={color} strokeWidth={5} strokeLinecap="round" />
  </svg>;
}

export const stickers = { trophy: TrophySticker, rocket: RocketSticker, sprout: SproutSticker, mountain: MountainSticker,
  plane: PlaneSticker, hourglass: HourglassSticker, backpack: BackpackSticker, clipboard: ClipboardSticker, shield: ShieldSticker };
export type StickerName = keyof typeof stickers;
