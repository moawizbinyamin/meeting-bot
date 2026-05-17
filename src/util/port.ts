import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

/**
 * Kill any process listening on the given TCP port (except current pid).
 * Used on startup and after interrupt so restarts don't hit EADDRINUSE.
 */
export async function killProcessOnPort(port: number): Promise<number[]> {
  const currentPid = process.pid;
  const killed: number[] = [];

  try {
    if (process.platform === 'win32') {
      const { stdout } = await execAsync(
        `netstat -ano | findstr ":${port}" | findstr LISTENING`
      );
      const pids = new Set<number>();
      for (const line of stdout.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        const pid = Number(trimmed.split(/\s+/).pop());
        if (pid && pid !== currentPid) pids.add(pid);
      }
      for (const pid of pids) {
        try {
          await execAsync(`taskkill /PID ${pid} /F`);
          killed.push(pid);
        } catch {
          // already gone
        }
      }
    } else {
      const { stdout } = await execAsync(`lsof -ti tcp:${port} -sTCP:LISTEN 2>/dev/null || true`);
      for (const line of stdout.split('\n')) {
        const pid = Number(line.trim());
        if (pid && pid !== currentPid) {
          try {
            process.kill(pid, 'SIGKILL');
            killed.push(pid);
          } catch {
            // ignore
          }
        }
      }
    }
  } catch {
    // nothing listening or command failed
  }

  return killed;
}

export async function ensurePortAvailable(port: number): Promise<void> {
  const killed = await killProcessOnPort(port);
  if (killed.length > 0) {
    console.log(`Freed port ${port} (stopped PIDs: ${killed.join(', ')})`);
    await new Promise((r) => setTimeout(r, 500));
  }
}
