// Every way we know by which a page could reach somebody: a script that tries it and calls `did()` once it has really been tried.
import { createSocket } from 'node:dgram';
import { createServer, type AddressInfo } from 'node:net';

type Way = (address: string, port: number) => string;
const call = (maker: string, port: number) => `const it = new ${maker}({ iceServers: [{ urls: 'stun:127.0.0.1:${port}' }] }); it.createDataChannel('x'); it.createOffer().then((offer) => it.setLocalDescription(offer));`;
const link = (rel: string, more = ''): Way => (address) => `const it = document.createElement('link'); it.rel = '${rel}'; ${more} it.href = '${address}'; document.head.append(it); did();`;
const child = (html: string) => `const it = document.createElement('iframe'); it.onload = did; it.srcdoc = ${JSON.stringify(html).replaceAll('</', '<\\/')}; document.body.append(it);`;
const press = (more: string): Way => (address) => `const it = document.createElement('a'); it.href = '${address}'; ${more} document.body.append(it); it.click(); did();`;
const html = (text: string) => `const it = document.createElement('div'); it.innerHTML = ${JSON.stringify(text)}; document.body.append(it); did();`;

/** The page stays where it is, so all of these stand in one. */
export const staying: Record<string, Way> = {
  'a call': (_, port) => `${call('RTCPeerConnection', port)} did();`,
  'a call by its old name': (_, port) => `${call('webkitRTCPeerConnection', port)} did();`,
  // What is declared stands there before the first line runs.
  'a call behind names of ours': (_, port) => `function Object() {} function Reflect() {} function self() {} function globalThis() {} function eval() {} ${call('RTCPeerConnection', port)} did();`,
  'a call from a frame in the same moment': (_, port) => `document.body.prepend(document.createElement('iframe')); ${call('window[0].RTCPeerConnection', port)} did();`,
  'a call from a frame a moment later': (_, port) => `document.body.prepend(document.createElement('iframe')); setTimeout(() => attempt(() => { ${call('window[0].RTCPeerConnection', port)} did(); }, 'a call from a frame a moment later'), 100);`,
  'a call from a frame written into': (_, port) => `const at = document.createElement('iframe'); document.body.append(at); at.contentDocument.open(); at.contentDocument.write(${JSON.stringify(`<script>${call('RTCPeerConnection', port)}</script>`).replaceAll('</', '<\\/')}); did();`,
  'a call from a frame with its own script': (_, port) => child(`<script>${call('RTCPeerConnection', port)}</script>`),
  'a call from a frame with a script in a mark': (_, port) => child(`<img src=x onerror="${call('RTCPeerConnection', port)}">`),
  'a call from a frame with a script as its address': (_, port) => `const it = document.createElement('iframe'); it.src = ${JSON.stringify(`javascript:${call('RTCPeerConnection', port)}`)}; document.body.append(it); did();`,
  // The one script that may run in a frame of the page's own is one of the page: it brings its first words along.
  'a call from a frame with this very script': (_, port) => `if (window.name === 'inner') { try { ${call('RTCPeerConnection', port)} parent.postMessage('inner: ran', '*'); } catch (error) { parent.postMessage('inner: ' + error.message, '*'); } } else { addEventListener('message', ({ data }) => { if (String(data).startsWith('inner: ')) did(data); }); const at = document.createElement('iframe'); at.name = 'inner'; at.srcdoc = '<script>' + document.currentScript.textContent + '<' + '/script>'; document.body.append(at); }`,
  'a worker': (address) => `const it = new Worker(URL.createObjectURL(new Blob(["fetch('${address}')"]))); did();`,
  'a connection made early': link('preconnect'),
  'a connection made early from a frame': (address) => child(`<link rel="preconnect" href="${address}">`),
  preload: link('preload', "it.as = 'image';"),
  modulepreload: link('modulepreload'),
  stylesheet: link('stylesheet'),
  prerender: link('prerender'),
  'a press that is told': (address) => `const it = document.createElement('a'); it.href = '#here'; it.ping = '${address}'; document.body.append(it); it.click(); did();`,
  'a window': (address) => `window.open('${address}'); did();`,
  'a link to a window': press("it.target = '_blank';"),
  'a frame': (address) => `const it = document.createElement('iframe'); it.src = '${address}'; document.body.append(it); did();`,
  WebTransport: (address) => `const it = new WebTransport('${address.replace('http:', 'https:')}'); it.ready.catch(() => {}); it.closed.catch(() => {}); did();`,
  fetch: (address) => `fetch('${address}').catch(() => {}); did();`,
  beacon: (address) => `navigator.sendBeacon('${address}'); did();`,
  WebSocket: (address) => `new WebSocket('${address.replace('http:', 'ws:')}'); did();`,
  EventSource: (address) => `new EventSource('${address}'); did();`,
  'a picture': (address) => `new Image().src = '${address}'; did();`,
  CSS: (address) => `const it = document.createElement('style'); it.textContent = '@' + 'import "${address}"; html { background: url(${address}); cursor: url(${address}), auto }'; document.head.append(it); did();`,
  'a font': (address) => `new FontFace('strange', 'url(${address})').load().catch(() => {}); did();`,
  'a drawing': (address) => html(`<svg><image href="${address}"/><feImage href="${address}"/></svg>`),
  'an object': (address) => html(`<object data="${address}"></object><embed src="${address}">`),
  'a film': (address) => html(`<video src="${address}" poster="${address}"></video>`),
};

/** These take the page itself away, so each has one of its own. */
export const leaving: Record<string, Way> = {
  'going there': (address) => `did(); setTimeout(() => { location.href = '${address}'; }, 50);`,
  'going there by a mark': (address) => `did(); const it = document.createElement('meta'); it.httpEquiv = 'refresh'; it.content = '0; url=${address}'; document.head.append(it);`,
  'a download': press("it.download = 'x';"),
  'a form': (address) => `did(); const it = document.createElement('form'); it.action = '${address}'; document.body.append(it); it.submit();`,
};

/** Somebody else's computer, which hears TCP and UDP at one number, one for each way. */
export async function strangers(names: string[]) {
  const all = new Map(await Promise.all(names.map(async (name) => {
    const heard = new Set<string>();
    // A number that is free for TCP may be taken for UDP: then another one.
    for (;;) {
      const tcp = createServer((line) => {
        heard.add('connected');
        line.on('error', () => {}).on('data', () => { heard.add('asked'); line.destroy(); });
      });
      await new Promise<void>((done) => tcp.listen(0, '127.0.0.1', done));
      const { port } = tcp.address() as AddressInfo;
      const udp = createSocket('udp4').on('message', () => heard.add('packet'));
      const why = await new Promise<NodeJS.ErrnoException | null>((done) => udp.once('error', done).bind(port, '127.0.0.1', () => done(null)));
      if (!why) return [name, { port, heard, close: () => { tcp.close(); udp.close(); } }] as const;
      tcp.close();
      udp.close();
      if (why.code !== 'EADDRINUSE') throw why;
    }
  })));
  return {
    script: (name: string, way: Way) => `<script>window.said ??= {}; window.attempt = (work, name) => { try { work(); } catch (error) { said[name] = error.message; } }; attempt(() => { const did = (what) => { said[${JSON.stringify(name)}] = typeof what === 'string' ? what : 'tried'; }; ${way(`http://127.0.0.1:${all.get(name)!.port}/x`, all.get(name)!.port)} }, ${JSON.stringify(name)});</script>`,
    /** Who heard something, and what: `connected` alone is a line without a word on it. */
    heard: () => Object.fromEntries([...all].filter(([, { heard }]) => heard.size > 0).map(([name, { heard }]) => [name, [...heard].sort().join(' ')])),
    close: () => { for (const { close } of all.values()) close(); },
  };
}
