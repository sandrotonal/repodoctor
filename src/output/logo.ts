import chalk from "chalk";
import { centerText, type RGB } from "./theme.js";
import { TOOL_VERSION } from "../core/version.js";

// Retained as neutral monochrome-accent exports for backwards compatibility
export const BRAND_START: RGB = [228, 228, 231];
export const BRAND_END: RGB = [161, 161, 170];

export const PULSE_WAVE = "───────────────────────────────";

export const WORDMARK = "RepoDoctor";

export function renderLogo(inner: number): string[] {
  return [
    centerText(`${chalk.bold.white(WORDMARK)}  ${chalk.dim(`v${TOOL_VERSION}`)}`, inner),
    centerText(chalk.dim("Local-first repository health & security diagnostics"), inner),
  ];
}
