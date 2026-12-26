export const CELESTIAL_ABOUT_URL = "https://celestialchurch.com/about-us-2/";
export const CELESTIAL_COURTESY = "Courtesy: celestialchurch.com";

export const CELESTIAL_ABOUT_LINKS = [
  { slug: "brief-history", path: "/worldwide/about/brief-history", title: "Brief History", url: "https://celestialchurch.com/about-us-2/brief-history-of-celestial-church-of-christ/" },
  { slug: "biblical-justification", path: "/worldwide/about/biblical-justification", title: "Biblical Justification", url: "https://celestialchurch.com/about-us-2/biblical-justification-for-celestial-church-of-christ/" },
  { slug: "mode-of-worship", path: "/worldwide/about/mode-of-worship", title: "Mode of Worship", url: "https://celestialchurch.com/about-us-2/full-width-page/" },
  { slug: "code-of-conduct", path: "/worldwide/about/code-of-conduct", title: "Our Code of Conduct", url: "https://celestialchurch.com/about-us-2/our-code-of-conduct/" },
  { slug: "days-of-worship", path: "/worldwide/about/days-of-worship", title: "Days of Worship", url: "https://celestialchurch.com/about-us-2/days-of-our-worship-at-celestial-church-of-christ/" },
];

export function aboutBlocks(body) {
  const blocks = [];
  let paragraph = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ type: "paragraph", text: paragraph.join("\n") });
    paragraph = [];
  };
  for (const line of String(body || "").replace(/\r\n?/g, "\n").split("\n")) {
    const heading = line.match(/^(#{1,6})\s+(.+?)\s*$/);
    if (heading) {
      flush();
      blocks.push({ type: "heading", level: Math.min(6, Math.max(2, heading[1].length)), text: heading[2] });
    } else if (!line.trim()) {
      flush();
    } else {
      paragraph.push(line);
    }
  }
  flush();
  return blocks;
}

export function sectionBlocks(body) {
  const result = [];
  for (const block of aboutBlocks(body)) {
    if (block.type !== "paragraph") {
      result.push(block);
      continue;
    }
    const lines = block.text.split("\n");
    const tableRow = (line) => /^\|.*\|$/.test(line.trim()) && line.trim().length > 1;
    if (lines.every(tableRow)) {
      result.push({
        type: "table",
        rows: lines.map((line) => line.trim().slice(1, -1).split("|").map((cell) => cell.trim())),
      });
      continue;
    }
    const match = lines.length === 1 ? lines[0].match(/^(?:(-)|(\d+)\.)\s+(.+)$/) : null;
    if (match) {
      const ordered = !match[1];
      const previous = result.at(-1);
      const item = { text: match[3], number: ordered ? Number(match[2]) : null };
      if (previous?.type === "list" && previous.ordered === ordered &&
          (!ordered || previous.items.at(-1).number + 1 === item.number)) {
        previous.items.push(item);
      } else {
        result.push({ type: "list", ordered, items: [item] });
      }
      continue;
    }
    result.push(block);
  }
  return result;
}
