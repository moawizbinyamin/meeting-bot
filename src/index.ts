// Ensure global Web Crypto API is available (needed by Azure SDK, polyfill for older Node versions)
import './shims/crypto-polyfill';
import http from 'http';
import app, { redisConsumerService, setGracefulShutdown } from './app';
import { globalJobStore } from './lib/globalJobStore';
import messageBroker from './connect/messageBroker';
import config from './config';
import { ensurePortAvailable, killProcessOnPort } from './util/port';

const port = Number(config.port) || 3000;
const shutdownJobWaitMs = process.env.SHUTDOWN_JOB_WAIT_MS
  ? Number(process.env.SHUTDOWN_JOB_WAIT_MS)
  : 10000;

// Create Express server
const server = http.createServer(app);

let shutdownInProgress = false;

function listen(): void {
  server.listen(port, () => {
    console.log(`Server is running on http://localhost:${port}`);
  });
}

server.on('error', async (err: NodeJS.ErrnoException) => {
  if (err.code === 'EADDRINUSE') {
    console.log(`Port ${port} is in use — stopping the old process...`);
    await ensurePortAvailable(port);
    listen();
    return;
  }
  console.error('Server error:', err);
  process.exit(1);
});

/** Start server after clearing any stale listener on this port */
async function start(): Promise<void> {
  await ensurePortAvailable(port);
  listen();
}

const initiateGracefulShutdown = async () => {
  if (shutdownInProgress) {
    console.log('Shutdown already in progress, ignoring signal');
    return;
  }

  shutdownInProgress = true;
  console.log('Initiating graceful shutdown...');

  try {
    setGracefulShutdown(1);
    globalJobStore.requestShutdown();

    const completed = await Promise.race([
      globalJobStore.waitForCompletion().then(() => true),
      new Promise<false>((resolve) => {
        setTimeout(() => resolve(false), shutdownJobWaitMs);
      }),
    ]);

    if (!completed) {
      console.log(
        `Stopping now (${shutdownJobWaitMs / 1000}s limit) — meeting job may still be running in the browser`
      );
    }

    await closeServerAndExit();
  } catch (error) {
    console.error('Error during graceful shutdown:', error);
    await closeServerAndExit(1);
  }
};

async function closeServerAndExit(code = 0): Promise<void> {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
    // Force-close open connections so the port is released immediately
    if (typeof server.closeAllConnections === 'function') {
      server.closeAllConnections();
    }
    setTimeout(resolve, 2000);
  });

  console.log('HTTP server closed.');

  if (config.isRedisEnabled) {
    try {
      await redisConsumerService.shutdown();
      await messageBroker.quitClientGracefully();
    } catch (e) {
      console.error('Redis shutdown error:', e);
    }
  }

  // Belt-and-suspenders: free the port if anything else is still bound
  await killProcessOnPort(port);

  console.log('Exiting.');
  process.exit(code);
}

process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', err);
});

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled Rejection:', reason);
});

process.on('SIGTERM', () => {
  console.log('SIGTERM received — shutting down');
  initiateGracefulShutdown();
});

process.on('SIGINT', () => {
  console.log('SIGINT received — shutting down');
  initiateGracefulShutdown();
});

process.on('SIGABRT', () => {
  console.log('SIGABRT received — shutting down');
  initiateGracefulShutdown();
});

export const gracefulShutdownApp = () => {
  closeServerAndExit();
};

void start();
