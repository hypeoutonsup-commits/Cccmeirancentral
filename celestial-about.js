export const CELESTIAL_ABOUT_URL = "https://celestialchurch.com/about-us-2/";
export const CELESTIAL_COURTESY =
  "This page is provided courtesy of the Celestial Church of Christ Worldwide (celestialchurch.com). It is their content and not from the CCC Meiran Central Parish website.";

export const CELESTIAL_ABOUT_LINKS = [
  { title: "Brief History", url: "https://celestialchurch.com/about-us-2/brief-history-of-celestial-church-of-christ/" },
  { title: "Biblical Justification", url: "https://celestialchurch.com/about-us-2/biblical-justification-for-celestial-church-of-christ/" },
  { title: "Mode of Worship", url: "https://celestialchurch.com/about-us-2/full-width-page/" },
  { title: "Our Code of Conduct", url: "https://celestialchurch.com/about-us-2/our-code-of-conduct/" },
  { title: "Days of Worship", url: "https://celestialchurch.com/about-us-2/days-of-our-worship-at-celestial-church-of-christ/" },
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
