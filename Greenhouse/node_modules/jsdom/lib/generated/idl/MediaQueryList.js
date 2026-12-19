"use strict";

const conversions = require("webidl-conversions");
const utils = require("./utils.js");

const EventListener = require("./EventListener.js");
const EventHandlerNonNull = require("./EventHandlerNonNull.js");
const ctorRegistrySymbol = utils.ctorRegistrySymbol;
const EventTarget = require("./EventTarget.js");

const interfaceName = "MediaQueryList";

const $interfaceDescriptor = utils.createInterfaceDescriptor(() => EventTarget.interfaceDescriptor);
exports.interfaceDescriptor = $interfaceDescriptor;

function $requireImpl(wrapper, globalObject, context) {
  return utils.requireImplForWrapper(
    wrapper,
    $interfaceDescriptor,
    globalObject,
    interfaceName,
    context,
  );
}

exports.is = (value) => {
  return utils.implForWrapperWithInterface(value, $interfaceDescriptor) !== null;
};
exports.isImpl = (value) => {
  return utils.isObject(value) && value instanceof Impl.implementation;
};
exports.convert = (globalObject, value, { context = "The provided value" } = {}) => {
  const impl = utils.implForWrapperWithInterface(value, $interfaceDescriptor);
  if (impl !== null) {
    return impl;
  }
  throw new globalObject.TypeError(`${context} is not of type 'MediaQueryList'.`);
};

function makeWrapper(globalObject, newTarget) {
  let proto;
  if (newTarget !== undefined) {
    proto = newTarget.prototype;
  }

  if (!utils.isObject(proto)) {
    proto = globalObject[ctorRegistrySymbol]["MediaQueryList"].prototype;
  }

  return Object.create(proto);
}

exports.create = (globalObject, constructorArgs, privateData) => {
  const wrapper = makeWrapper(globalObject);
  return exports.setup(wrapper, globalObject, constructorArgs, privateData);
};

exports.createImpl = (globalObject, constructorArgs, privateData) => {
  const wrapper = exports.create(globalObject, constructorArgs, privateData);
  return utils.implForWrapper(wrapper);
};

exports._internalSetup = (wrapper, globalObject) => {
  EventTarget._internalSetup(wrapper, globalObject);
};

exports.setup = (wrapper, globalObject, constructorArgs = [], privateData = {}) => {
  privateData.wrapper = wrapper;

  exports._internalSetup(wrapper, globalObject);
  const impl = new Impl.implementation(globalObject, constructorArgs, privateData);

  utils.registerWrapper(wrapper, impl, $interfaceDescriptor);
  impl[utils.wrapperSymbol] = wrapper;
  if (Impl.init) {
    Impl.init(impl);
  }
  return wrapper;
};

exports.new = (globalObject, newTarget) => {
  const wrapper = makeWrapper(globalObject, newTarget);

  exports._internalSetup(wrapper, globalObject);
  const impl = Object.create(Impl.implementation.prototype);

  utils.registerWrapper(wrapper, impl, $interfaceDescriptor);
  impl[utils.wrapperSymbol] = wrapper;
  if (Impl.init) {
    Impl.init(impl);
  }
  return impl;
};

const exposed = new Set(["Window"]);

exports.install = (globalObject, globalNames) => {
  if (!globalNames.some((globalName) => exposed.has(globalName))) {
    return;
  }

  const ctorRegistry = utils.initCtorRegistry(globalObject);
  class MediaQueryList extends globalObject.EventTarget {
    constructor() {
      throw new globalObject.TypeError("Illegal constructor");
    }

    addListener(callback) {
      const $impl = $requireImpl(this ?? globalObject, globalObject, "addListener");
      if (arguments.length < 1) {
        throw new globalObject.TypeError(
          `Failed to execute 'addListener' on 'MediaQueryList': 1 argument required, but only ${arguments.length} present.`,
        );
      }
      const args = [];
      {
        let curArg = arguments[0];
        if (curArg === null || curArg === undefined) {
          curArg = null;
        } else {
          curArg = EventListener.convert(globalObject, curArg, {
            context: `Failed to execute 'addListener' on 'MediaQueryList': parameter 1`,
          });
        }
        args.push(curArg);
      }
      return $impl.addListener(...args);
    }

    removeListener(callback) {
      const $impl = $requireImpl(this ?? globalObject, globalObject, "removeListener");
      if (arguments.length < 1) {
        throw new globalObject.TypeError(
          `Failed to execute 'removeListener' on 'MediaQueryList': 1 argument required, but only ${arguments.length} present.`,
        );
      }
      const args = [];
      {
        let curArg = arguments[0];
        if (curArg === null || curArg === undefined) {
          curArg = null;
        } else {
          curArg = EventListener.convert(globalObject, curArg, {
            context: `Failed to execute 'removeListener' on 'MediaQueryList': parameter 1`,
          });
        }
        args.push(curArg);
      }
      return $impl.removeListener(...args);
    }

    get media() {
      const $impl = $requireImpl(this ?? globalObject, globalObject, "get media");
      return utils.tryWrapperForImpl($impl["media"]);
    }

    get matches() {
      const $impl = $requireImpl(this ?? globalObject, globalObject, "get matches");
      return $impl["matches"];
    }

    get onchange() {
      const $impl = $requireImpl(this ?? globalObject, globalObject, "get onchange");
      return utils.tryWrapperForImpl($impl["onchange"]);
    }

    set onchange(V) {
      const $impl = $requireImpl(this ?? globalObject, globalObject, "set onchange");

      if (!utils.isObject(V)) {
        V = null;
      } else {
        V = EventHandlerNonNull.convert(globalObject, V, {
          context: `Failed to set the 'onchange' property on 'MediaQueryList': The provided value`,
        });
      }
      $impl["onchange"] = V;
    }
  }
  Object.defineProperties(MediaQueryList.prototype, {
    addListener: { enumerable: true },
    removeListener: { enumerable: true },
    media: { enumerable: true },
    matches: { enumerable: true },
    onchange: { enumerable: true },
    [Symbol.toStringTag]: { value: "MediaQueryList", configurable: true },
  });
  ctorRegistry[interfaceName] = MediaQueryList;

  Object.defineProperty(globalObject, interfaceName, {
    configurable: true,
    writable: true,
    value: MediaQueryList,
  });
};

const Impl = require("../../jsdom/living/css/MediaQueryList-impl.js");
