import "./styles.css";
import { startApp } from "./core/app";
import { afterburner, turbofan, turbojet, turboprop } from "./models/engines";
import { ramjetModel, scramjetModel } from "./models/ramScram";

startApp([turbofan, turbojet, afterburner, turboprop, ramjetModel, scramjetModel]);
