// Replaces Effect's default console logger, so each host decides where warnings go.
import * as Logger from "effect/Logger";

export const loggerLayer = (write: (message: string) => void) =>
  Logger.layer([Logger.make(({ message }) => write(String(message)))]);
