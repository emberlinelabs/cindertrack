// `node core/pair.ts`: `cindertrack pair` by its older name.
process.argv.splice(2, 0, 'pair');
await import('./command.ts');
export {};
