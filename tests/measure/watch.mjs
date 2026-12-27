// Plain JavaScript, or Node would load for it what takes types out, and the core would seem heavier than it is.
// Loaded first by the core that is measured (`node --import`): it says how long the core answered nobody. Of that `own` is what it worked itself; the rest
// it waited for the disk, or for a processor that others had.
let last = performance.now();
let cpu = process.threadCpuUsage();
let longest = { ms: 0, own: 0 };
const every = 5;
setInterval(() => {
  const [now, used] = [performance.now(), process.threadCpuUsage()];
  const ms = now - last - every;
  if (ms > longest.ms) longest = { ms, own: (used.user + used.system - cpu.user - cpu.system) / 1000 };
  [last, cpu] = [now, used];
}, every).unref();

process.on('message', () => {
  process.send(longest);
  longest = { ms: 0, own: 0 };
});
process.channel?.unref();
