const fs = require("fs");
const path = require("path");

const detailsDir = path.join(__dirname, "..", "src", "data", "career_details");
const files = fs.readdirSync(detailsDir).filter((f) => f.endsWith(".ts") && f !== "types.ts");

const careerSlugs = [];

files.forEach((file) => {
  const content = fs.readFileSync(path.join(detailsDir, file), "utf-8");
  const regex = /"([^"]+)":\s*\{\s*listName:/g;
  let match;
  while ((match = regex.exec(content)) !== null) {
    if (/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(match[1])) careerSlugs.push(match[1]);
  }
});

const uniqueCareerSlugs = [...new Set(careerSlugs)].sort();

// Omit lastmod unless the actual content modification date is known.

let xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:xhtml="http://www.w3.org/1999/xhtml">
  <!-- Core discovery pages -->
  <url>
    <loc>https://www.zertainity.in/</loc>
    <xhtml:link rel="alternate" hreflang="en-IN" href="https://www.zertainity.in/" />
  </url>
  <url>
    <loc>https://www.zertainity.in/education-level</loc>
    <xhtml:link rel="alternate" hreflang="en-IN" href="https://www.zertainity.in/education-level" />
  </url>

  <url>
    <loc>https://www.zertainity.in/quiz</loc>
    <xhtml:link rel="alternate" hreflang="en-IN" href="https://www.zertainity.in/quiz" />
  </url>

    <!-- High-intent exploration pages -->
  <url>
    <loc>https://www.zertainity.in/careers</loc>
    <xhtml:link rel="alternate" hreflang="en-IN" href="https://www.zertainity.in/careers" />
  </url>
  <url>
    <loc>https://www.zertainity.in/compare</loc>
    <xhtml:link rel="alternate" hreflang="en-IN" href="https://www.zertainity.in/compare" />
  </url>
  <url>
    <loc>https://www.zertainity.in/pathways</loc>
    <xhtml:link rel="alternate" hreflang="en-IN" href="https://www.zertainity.in/pathways" />
  </url>
  <url>
    <loc>https://www.zertainity.in/exams</loc>
    <xhtml:link rel="alternate" hreflang="en-IN" href="https://www.zertainity.in/exams" />
  </url>
  <url>
    <loc>https://www.zertainity.in/methodology</loc>
    <xhtml:link rel="alternate" hreflang="en-IN" href="https://www.zertainity.in/methodology" />
  </url>

  <!-- Individual In-Depth Sourced Career Guides -->
`;

uniqueCareerSlugs.forEach((slug) => {
  xml += `  <url>
    <loc>https://www.zertainity.in/careers/${slug}</loc>
    <xhtml:link rel="alternate" hreflang="en-IN" href="https://www.zertainity.in/careers/${slug}" />
  </url>\n`;
});

const guideDir = path.join(__dirname, "..", "public", "guides");
const guidePaths = ["/guides/", ...fs.readdirSync(guideDir, { withFileTypes: true }).filter(d => d.isDirectory() && fs.existsSync(path.join(guideDir,d.name,"index.html"))).map(d => `/guides/${d.name}/`).sort()];
for (const route of guidePaths) {
  xml += `  <url><loc>https://www.zertainity.in${route}</loc></url>\n`;
}

xml += `
  <!-- Trust & Platform Pages -->
  <url>
    <loc>https://www.zertainity.in/about</loc>
    <xhtml:link rel="alternate" hreflang="en-IN" href="https://www.zertainity.in/about" />
  </url>
  <url>
    <loc>https://www.zertainity.in/contact</loc>
    <xhtml:link rel="alternate" hreflang="en-IN" href="https://www.zertainity.in/contact" />
  </url>
  <url>
    <loc>https://www.zertainity.in/privacy-policy</loc>
    <xhtml:link rel="alternate" hreflang="en-IN" href="https://www.zertainity.in/privacy-policy" />
  </url>
  <url>
    <loc>https://www.zertainity.in/terms-of-service</loc>
    <xhtml:link rel="alternate" hreflang="en-IN" href="https://www.zertainity.in/terms-of-service" />
  </url>
  <url>
    <loc>https://www.zertainity.in/disclaimer</loc>
    <xhtml:link rel="alternate" hreflang="en-IN" href="https://www.zertainity.in/disclaimer" />
  </url>
</urlset>
`;

const sitemapPath = path.join(__dirname, "..", "public", "sitemap.xml");
fs.writeFileSync(sitemapPath, xml.trim(), "utf-8");
console.log(`✅ Generated sitemap with ${uniqueCareerSlugs.length} career detail URLs at ${sitemapPath}`);
