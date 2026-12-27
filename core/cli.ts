#!/usr/bin/env node
import { runCommand } from './agent-tools/command.ts';

const { ok, text } = await runCommand(process.argv.slice(2), process.env);
console.log(text);
process.exitCode = ok ? 0 : 1;
