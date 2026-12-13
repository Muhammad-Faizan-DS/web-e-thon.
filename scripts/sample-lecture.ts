/**
 * Writes the fictional Exam Studio sample lecture (public/samples) from the same page text the server replays
 * (src/server/studio-demo.ts), so uploading the PDF is recognised as the sample. Run: pnpm studio:sample
 */
import { createElement as h } from "react";
import { Document, Page, StyleSheet, Text, View, renderToFile } from "@react-pdf/renderer";
import { SAMPLE_LECTURE_FILE, SAMPLE_PAGES } from "../src/server/studio-demo";

const styles = StyleSheet.create({
  page: { padding: 56, fontFamily: "Helvetica", fontSize: 12, lineHeight: 1.5, color: "#1f2a24" },
  head: { fontSize: 9, color: "#5b6b62", marginBottom: 18 },
  para: { marginBottom: 10 },
  foot: { position: "absolute", bottom: 32, left: 56, right: 56, fontSize: 9, color: "#5b6b62" },
});

const doc = h(Document, { title: "DS-101 Lecture 3: Evaluating classifiers (fictional sample)", author: "FairMark demo" },
  ...SAMPLE_PAGES.map((page, index) => h(Page, { key: index, size: "A4", style: styles.page },
    h(View, null, ...page.text.split("\n").map((line, i) => h(Text, { key: i, style: styles.para }, line))))));

void renderToFile(doc, "public" + SAMPLE_LECTURE_FILE).then(() => console.log("Wrote public" + SAMPLE_LECTURE_FILE));
