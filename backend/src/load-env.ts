import { config } from 'dotenv';
import { existsSync } from 'fs';
import { resolve } from 'path';

// Load local .env before any other module is evaluated, but never overwrite variables
// already injected by the container runtime (e.g. Docker Compose env_file / environment).
const envPath = resolve(__dirname, '../../.env');
if (existsSync(envPath)) {
  config({ path: envPath, override: false });
}
