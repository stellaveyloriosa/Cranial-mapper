export const head = (title: string, description: string) => () => ({
  meta: [
    { title: `${title} · Cranial Mapper` },
    { name: "description", content: description },
    { property: "og:title", content: `${title} · Cranial Mapper` },
    { property: "og:description", content: description },
    { property: "og:type", content: "website" },
    { name: "twitter:card", content: "summary" },
  ],
});
