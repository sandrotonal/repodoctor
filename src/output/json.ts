import type { ScanResult } from "../core/types.js";
import { redactSensitiveData } from "../core/redact.js";

export function formatJson(result: ScanResult): string {
  return `${JSON.stringify(redactSensitiveData(result), null, 2)}\n`;
}

export function renderJson(result: ScanResult): void {
  process.stdout.write(formatJson(result));
}
