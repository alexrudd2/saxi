/** biome-ignore-all lint/suspicious/noEqualsToNull: better than !== null & !== undefined */
import { EventEmitter } from "node:events";
import type { OpenOptions } from "@serialport/bindings-interface";
import { SerialPort as NodeSerialPort } from "serialport";

function readableStreamFromAsyncIterable<T>(iterable: AsyncIterable<T>) {
  const it = iterable[Symbol.asyncIterator]();
  return new ReadableStream(
    {
      async pull(controller) {
        const { done, value } = await it.next();
        if (done) {
          controller.close();
        } else {
          controller.enqueue(value);
        }
      },
      async cancel() {
        await it.return?.();
      },
    },
    { highWaterMark: 0 },
  );
}
interface SerialPortOpenOptions extends Omit<OpenOptions, "parity"> {
  parity?: ParityType;
}

export class SerialPortSerialPort extends EventEmitter implements SerialPort {
  private _path: string;
  private _port!: NodeSerialPort;

  public constructor(path: string) {
    super();
    this._path = path;
  }

  public onconnect: ((this: SerialPort, ev: Event) => void) | null = null;
  public ondisconnect: ((this: SerialPort, ev: Event) => void) | null = null;
  public readable!: ReadableStream<Uint8Array>;
  public writable!: WritableStream<Uint8Array>;
  public connected = false;

  public forget(): Promise<void> {
    return Promise.resolve();
  }

  public open(options: SerialOptions): Promise<void> {
    const opts: SerialPortOpenOptions = {
      baudRate: options.baudRate,
      path: this._path,
    };
    if (options.dataBits != null) opts.dataBits = options.dataBits;
    if (options.stopBits != null) opts.stopBits = options.stopBits;
    if (options.parity != null) opts.parity = options.parity;

    return new Promise((resolve, reject) => {
      this._port = new NodeSerialPort(opts, (openErr) => {
        this._port.once("close", () => this.emit("disconnect"));
        if (openErr) {
          reject(openErr);
          return;
        }
        this.wakeOnSerialEvents();
        this.connected = true;
        resolve();
      });
      this.readable = readableStreamFromAsyncIterable(this._port);
      this.writable = new WritableStream({
        write: (chunk) => {
          return new Promise((resolve, reject) => {
            this._port.write(Buffer.from(chunk), (writeErr) => {
              if (writeErr) reject(writeErr);
              else resolve();
              // TODO: check bytesWritten?
            });
          });
        },
      });
    });
  }

  /**
   * Make sure that Node notices serial events as they happen.
   *
   * @serialport/bindings-cpp resolves promises from a native callback. Since
   * Node 26.4, that no longer runs the promise continuations, so they wait until
   * something else wakes up the event loop, and a plot stalls for seconds at every
   * command. Scheduling an immediate wakes it up right away.
   *
   * The Windows bindings don't have a poller, so this doesn't help there.
   *
   * @see https://github.com/serialport/node-serialport/issues/3151
   */
  private wakeOnSerialEvents(): void {
    const { poller } = this._port.port as unknown as { poller?: EventEmitter };
    const wake = () => void setImmediate(() => {});
    poller?.on("readable", wake);
    poller?.on("writable", wake);
  }

  public setSignals(signals: SerialOutputSignals): Promise<void> {
    return new Promise((resolve, reject) => {
      this._port.set(
        {
          dtr: signals.dataTerminalReady,
          rts: signals.requestToSend,
          brk: signals.break,
        },
        (err) => {
          if (err) reject(err);
          else resolve();
        },
      );
    });
  }
  public getSignals(): Promise<SerialInputSignals> {
    throw new Error("Method not implemented.");
  }
  public getInfo(): SerialPortInfo {
    throw new Error("Method not implemented.");
  }
  public close(): Promise<void> {
    return new Promise((resolve, reject) => {
      this._port.close((err) => {
        if (err) reject(err);
        else resolve();
        this.connected = false;
      });
    });
  }

  public addEventListener(
    type: "connect" | "disconnect",
    listener: (this: SerialPort, ev: Event) => void,
    useCapture?: boolean,
  ): void;
  public addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ): void;
  // biome-ignore lint/suspicious/noExplicitAny: match EventEmitter
  public addEventListener(type: any, listener: any, options?: any): void {
    if (typeof options === "object" && options.once) {
      this.once(type, listener);
    } else {
      this.on(type, listener);
    }
  }

  public removeEventListener(
    type: "connect" | "disconnect",
    callback: (this: SerialPort, ev: Event) => void,
    useCapture?: boolean,
  ): void;
  public removeEventListener(
    type: string,
    callback: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions,
  ): void;
  // biome-ignore lint/suspicious/noExplicitAny: match EventEmitter
  public removeEventListener(type: any, callback: any, _options?: any): void {
    this.off(type, callback);
  }

  public dispatchEvent(event: Event): boolean {
    return this.emit(event.type);
  }
}
