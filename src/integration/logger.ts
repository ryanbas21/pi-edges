// Replaces Effect's default console logger, so each host decides where warnings go.
import { Logger } from "effect";

export const loggerLayer = (write: (message: string) => void) =>
  Logger.layer([Logger.make(({ message }) => write(String(message)))]);
