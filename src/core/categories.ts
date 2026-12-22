export const CATEGORY_ORDER = [
  "Project",
  "Security",
  "Packages",
  "CI/CD",
  "Frameworks",
  "Monorepo",
  "Dependencies",
  "TypeScript",
  "Node.js",
  "Environment",
  "Git",
  "Docker",
  "Ports",
  "Configuration",
] as const;

export type DiagnosticCategoryLabel = (typeof CATEGORY_ORDER)[number];

export function categoryOf(id: string): DiagnosticCategoryLabel {
  if (id.startsWith("secret") || id.startsWith("security") || id.startsWith("supply-chain")) {
    return "Security";
  }
  if (id.startsWith("packages.")) return "Packages";
  if (id.startsWith("ci.")) return "CI/CD";
  if (id.startsWith("framework")) return "Frameworks";
  if (id.startsWith("monorepo")) return "Monorepo";
  if (id.startsWith("typescript")) return "TypeScript";
  if (id.startsWith("docker")) return "Docker";
  if (id.startsWith("node")) return "Node.js";
  if (id.startsWith("package-") || id.startsWith("dependencies")) return "Dependencies";
  if (id.startsWith("env")) return "Environment";
  if (id.startsWith("git")) return "Git";
  if (id.startsWith("port")) return "Ports";
  if (
    id.startsWith("ignore.") ||
    id.startsWith("baseline.") ||
    id.startsWith("config.") ||
    id.startsWith("scan.")
  ) {
    return "Configuration";
  }
  return "Project";
}
