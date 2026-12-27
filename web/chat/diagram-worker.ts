import mermaid, { type MermaidConfig } from 'mermaid';
import type { DiagramAsked, DiagramDrawn } from './diagrams.ts';

/** What an agent wrote cannot change how it is drawn, nor bring styles of its own along. */
const configOf = ({ ink, soft, ground, raised, lift, edge, 'line-strong': line, minus, 'minus-row': minusRow }: DiagramAsked['colours']): MermaidConfig => ({
  startOnLoad: false, securityLevel: 'strict',
  secure: ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'maxEdges', 'theme', 'themeCSS', 'themeVariables', 'fontFamily'],
  // It is shown as a picture, which has no faces but those of the system.
  theme: 'base', fontFamily: 'system-ui, sans-serif',
  themeVariables: {
    background: ground, primaryColor: raised, primaryTextColor: ink, primaryBorderColor: edge, secondaryColor: lift, tertiaryColor: ground, lineColor: soft, textColor: ink,
    noteBkgColor: lift, noteTextColor: ink, noteBorderColor: line, edgeLabelBackground: ground, errorBkgColor: minusRow, errorTextColor: minus,
  },
});

self.onmessage = async ({ data: { id, text, colours, width: availableWidth } }: MessageEvent<DiagramAsked>) => {
  const drawn: DiagramDrawn = await mermaid.render(`d${id}`, text, { config: configOf(colours), availableWidth }).then(
    // A picture needs a size of its own; the drawing would take the width of the page around it.
    ({ svg, width, height }) => ({ id, svg: svg.replace(/^<svg\b[^>]*>/, (tag) => tag.replaceAll(/\s(?:width|height)="[^"]*"/g, '').replace(/max-width:[^;"]*;?/, '').replace('<svg', `<svg width="${Math.ceil(width)}" height="${Math.ceil(height)}"`)) }),
    (error: unknown) => ({ id, why: error instanceof Error ? error.message : String(error) }),
  );
  self.postMessage(drawn);
};
