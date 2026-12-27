'use strict';

// Loads variables from a .env file in the project root into process.env.
// Values already set in the shell win, so an exported key overrides the file.
// Requires Node 20.12 or later (process.loadEnvFile). Missing file is fine.

const fs = require('fs');
const path = require('path');

const ENV_PATH = path.join(__dirname, '..', '.env');

if (fs.existsSync(ENV_PATH)) {
  process.loadEnvFile(ENV_PATH);
}
