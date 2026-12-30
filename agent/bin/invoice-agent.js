#!/usr/bin/env node
import { run } from '../src/cli.js';

// Exit at once: a libp2p node may keep a timer or a socket for a while.
process.exit(await run(process.argv.slice(2)));
