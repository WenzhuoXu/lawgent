/**
 * Legal Helper's mark: a nine-lobed Material 3 "cookie" in the brand
 * gradient with a pair of scales. While the agent works the outline turns
 * slowly; the scales stay upright.
 */

import { useId } from "react";
import { cn } from "@/lib/utils";

export const COOKIE_PATH =
  "M24.00,1.96 L24.77,2.05 L25.52,2.31 L26.24,2.71 L26.92,3.23 L27.56,3.81 L28.16,4.41 L28.74,4.99 L29.31,5.49 L29.88,5.89 L30.49,6.18 L31.13,6.35 L31.83,6.41 L32.59,6.39 L33.40,6.32 L34.25,6.25 L35.12,6.21 L35.97,6.26 L36.78,6.41 L37.52,6.69 L38.17,7.12 L38.70,7.68 L39.10,8.36 L39.40,9.13 L39.59,9.96 L39.70,10.82 L39.78,11.67 L39.85,12.48 L39.96,13.23 L40.14,13.91 L40.42,14.52 L40.81,15.06 L41.31,15.56 L41.90,16.03 L42.57,16.50 L43.26,16.99 L43.95,17.52 L44.57,18.10 L45.10,18.74 L45.48,19.43 L45.70,20.17 L45.75,20.94 L45.62,21.73 L45.35,22.51 L44.96,23.27 L44.50,24.00 L44.01,24.70 L43.55,25.37 L43.15,26.01 L42.85,26.65 L42.67,27.29 L42.62,27.96 L42.68,28.66 L42.84,29.40 L43.04,30.19 L43.26,31.01 L43.45,31.86 L43.55,32.71 L43.54,33.53 L43.39,34.31 L43.09,35.02 L42.63,35.64 L42.03,36.16 L41.32,36.58 L40.53,36.91 L39.70,37.18 L38.88,37.40 L38.10,37.61 L37.38,37.85 L36.74,38.15 L36.19,38.53 L35.72,39.00 L35.32,39.58 L34.96,40.25 L34.61,40.98 L34.25,41.75 L33.85,42.52 L33.38,43.24 L32.84,43.86 L32.23,44.36 L31.54,44.71 L30.79,44.89 L29.99,44.90 L29.18,44.77 L28.36,44.52 L27.56,44.19 L26.79,43.83 L26.05,43.49 L25.34,43.21 L24.66,43.03 L24.00,42.96 L23.34,43.03 L22.66,43.21 L21.95,43.49 L21.21,43.83 L20.44,44.19 L19.64,44.52 L18.82,44.77 L18.01,44.90 L17.21,44.89 L16.46,44.71 L15.77,44.36 L15.16,43.86 L14.62,43.24 L14.15,42.52 L13.75,41.75 L13.39,40.98 L13.04,40.25 L12.68,39.58 L12.28,39.00 L11.81,38.53 L11.26,38.15 L10.62,37.85 L9.90,37.61 L9.12,37.40 L8.30,37.18 L7.47,36.91 L6.68,36.58 L5.97,36.16 L5.37,35.64 L4.91,35.02 L4.61,34.31 L4.46,33.53 L4.45,32.71 L4.55,31.86 L4.74,31.01 L4.96,30.19 L5.16,29.40 L5.32,28.66 L5.38,27.96 L5.33,27.29 L5.15,26.65 L4.85,26.01 L4.45,25.37 L3.99,24.70 L3.50,24.00 L3.04,23.27 L2.65,22.51 L2.38,21.73 L2.25,20.94 L2.30,20.17 L2.52,19.43 L2.90,18.74 L3.43,18.10 L4.05,17.52 L4.74,16.99 L5.43,16.50 L6.10,16.03 L6.69,15.56 L7.19,15.06 L7.58,14.52 L7.86,13.91 L8.04,13.23 L8.15,12.48 L8.22,11.67 L8.30,10.82 L8.41,9.96 L8.60,9.13 L8.90,8.36 L9.30,7.68 L9.83,7.12 L10.48,6.69 L11.22,6.41 L12.03,6.26 L12.88,6.21 L13.75,6.25 L14.60,6.32 L15.41,6.39 L16.17,6.41 L16.87,6.35 L17.51,6.18 L18.12,5.89 L18.69,5.49 L19.26,4.99 L19.84,4.41 L20.44,3.81 L21.08,3.23 L21.76,2.71 L22.48,2.31 L23.23,2.05Z";

export const SCALES_STROKES = (
  <>
    <path d="M24 13.5V33.5M18 33.5H30M13 17.5H35" />
    <path d="M13 17.5L9.6 25.5M13 17.5L16.4 25.5M35 17.5L31.6 25.5M35 17.5L38.4 25.5" />
    <path d="M9 25.5H17Q13 30.2 9 25.5ZM31 25.5H39Q35 30.2 31 25.5Z" />
  </>
);

export function AgentMark({ size = 28, working = false, className }: { size?: number; working?: boolean; className?: string }) {
  const id = useId().replace(/:/g, "");
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      aria-hidden
      className={cn("shrink-0 overflow-visible", className)}
    >
      <defs>
        <linearGradient id={`lh-g-${id}`} x1="6" y1="4" x2="44" y2="46" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#3b82f6" />
          <stop offset="0.55" stopColor="#5b6cf0" />
          <stop offset="1" stopColor="#8b5cf6" />
        </linearGradient>
      </defs>
      <path
        d={COOKIE_PATH}
        fill={`url(#lh-g-${id})`}
        className={cn("origin-center", working && "animate-[spin_6s_linear_infinite] motion-reduce:animate-none")}
        style={{ transformBox: "fill-box" }}
      />
      <g fill="none" stroke="#fff" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
        {SCALES_STROKES}
      </g>
      <g fill="#fff" stroke="none">
        <circle cx="24" cy="13" r="1.6" />
      </g>
    </svg>
  );
}
