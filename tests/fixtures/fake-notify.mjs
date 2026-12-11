#!/usr/bin/env node
// Stand-in for osascript in the browser tests (MC_NOTIFY_BIN), so no real notification is ever shown.
// It records the arguments it was given, one JSON line each, in the server's data folder.
import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
appendFileSync(join(process.env.MC_DATA_DIR ?? '.', 'notify-stand-in.log'), `${JSON.stringify(process.argv.slice(2))}\n`);
