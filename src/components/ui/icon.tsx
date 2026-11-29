import { cn } from "@/lib/utils";

/** A Material Symbols Rounded glyph by name (`search`, `description`, …). */
export function Icon({
  name,
  fill,
  size = 20,
  className,
}: {
  name: string;
  fill?: boolean;
  size?: number;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn("ms", fill && "ms-fill", className)}
      style={size !== 20 ? { fontSize: size } : undefined}
    >
      {name}
    </span>
  );
}

/** A home card's icon: a Material Symbols name, or the emoji the daily run wrote. */
export function CardIcon({ icon, className }: { icon: string; className?: string }) {
  return /^[a-z_]+$/.test(icon) ? (
    <Icon name={icon} className={className} />
  ) : (
    <span className={cn("text-lg leading-none", className)}>{icon}</span>
  );
}
