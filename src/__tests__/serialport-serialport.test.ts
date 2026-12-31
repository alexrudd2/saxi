import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { SerialPortSerialPort } from "../serialport-serialport.js";

// Stands in for an EBB: opens a virtual serial port, and answers every command after a short delay
const VIRTUAL_PORT = `
import os, pty, time, tty
master, slave = pty.openpty()
tty.setraw(slave)
print(os.ttyname(slave), flush=True)
buffer = b""
while True:
    buffer += os.read(master, 4096)
    while b"\\r" in buffer:
        _, buffer = buffer.split(b"\\r", 1)
        time.sleep(0.02)
        os.write(master, b"OK\\r\\n")
`;

// Windows has no virtual serial ports without installing a driver
describe.skipIf(process.platform === "win32")("SerialPortSerialPort", () => {
  let device: ChildProcess;
  let port: SerialPortSerialPort;

  beforeEach(async () => {
    device = spawn("python3", ["-c", VIRTUAL_PORT], { stdio: ["ignore", "pipe", "inherit"] });
    // biome-ignore lint/style/noNonNullAssertion: stdout is piped
    const [path] = await once(device.stdout!, "data");
    port = new SerialPortSerialPort(path.toString().trim());
    await port.open({ baudRate: 9600 });
  });

  afterEach(async () => {
    await port.close();
    device.kill();
  });

  // On Node >= 26.4, replies used to go unnoticed until something else woke up the event loop
  test("receives replies as soon as they arrive", { timeout: 5000 }, async () => {
    const reader = port.readable.getReader();
    const writer = port.writable.getWriter();
    const decoder = new TextDecoder();

    const start = performance.now();
    for (let i = 0; i < 20; i++) {
      await writer.write(new TextEncoder().encode("QM\r"));
      let reply = "";
      while (!reply.endsWith("\n")) {
        reply += decoder.decode((await reader.read()).value);
      }
      expect(reply).toBe("OK\r\n");
    }
    // 20 replies x 20ms, plus some slack
    expect(performance.now() - start).toBeLessThan(2000);
  });
});
