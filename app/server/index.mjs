// Entry point: `npm start`. Binds to loopback by default (HPG_HOST to change; see README for the access-gate caveat).
import path from 'node:path';
import { loadDotEnv, loadConfig } from './config/index.mjs';
import { createServices } from './bootstrap.mjs';
import { createApp } from './http/app.mjs';

loadDotEnv();
const config = loadConfig(process.env, { autoRun: process.env.HPG_AUTO_RUN !== '0' });
const svc = createServices(config);
const server = createApp(svc);

server.listen(config.port, config.host, () => {
  svc.events.say(`Server started: Hiring Plan Generator v${config.appVersion} is listening on http://${config.host}:${config.port} (AI provider: ${svc.providers.publicView().provider}; data folder: ${path.basename(config.dataDir)}).`);
  if (svc.events.file) svc.events.say(`Plain-language event log is being written to ${svc.events.file}.`);
  if (!svc.auth.configured()) svc.events.say('No demo password is set yet: open the app on this machine to set it on the sign-in screen, or set HPG_DEMO_PASSWORD.');
  if (!['127.0.0.1', '::1', 'localhost'].includes(config.host)) svc.logger.warn('Server is reachable beyond loopback: provider settings require a signed-in run owner; this is NOT an unrestricted hosted deployment.');
});

const shutdown = () => { server.close(() => { svc.store.close(); process.exit(0); }); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
