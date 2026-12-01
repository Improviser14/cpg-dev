"use strict";

// Build CPG's main stylesheet from ordered source modules.
// Run: npm run build:css
const fs = require("node:fs");
const path = require("node:path");
const CleanCSS = require("clean-css");

const root = path.resolve(__dirname, "..");
const styles = path.join(root, "public", "stylesheets");
const sourceFiles = [
  path.join(styles, "cpg-core.css"),
  path.join(styles, "components", "buttons.css"),
  path.join(styles, "components", "sections.css"),
  path.join(styles, "components", "services.css"),
  path.join(styles, "components", "implementation.css"),
  path.join(styles, "components", "audit.css"),
  path.join(styles, "components", "final-cta.css"),
  path.join(styles, "components", "footer-base.css"),
  path.join(styles, "components", "legacy.css"),
  path.join(styles, "components", "responsive.css"),
  path.join(styles, "components", "header.css"),
  path.join(styles, "pages", "contact.css"),
  path.join(styles, "pages", "about.css"),
  path.join(styles, "pages", "privacy.css"),
  path.join(styles, "pages", "mobile-cta.css"),
  path.join(styles, "components", "footer.css")
];

// Preserve the source text and exact original cascade order.
const combined = sourceFiles.map(file => fs.readFileSync(file, "utf8")).join("");
const result = new CleanCSS({ level: 1 }).minify(combined);
if (result.errors.length) {
  console.error(result.errors.join("\n"));
  process.exitCode = 1;
} else {
  for (const warning of result.warnings) console.warn(warning);
  fs.writeFileSync(path.join(styles, "cpg.css"), combined, "utf8");
  fs.writeFileSync(path.join(styles, "cpg.min.css"), result.styles, "utf8");
  console.log(`CSS built: ${Buffer.byteLength(combined)} bytes source; ${Buffer.byteLength(result.styles)} bytes minified`);
}
