/*
interface MessagingPeer {
  send(msg)
  disconnect()
  EVENT onReceive(msg)
  EVENT onDisconnect()
}
*/
function ExtensionMessagingPeer(port) {
  var self = this;
  this.send = function(msg) {
    port.postMessage(msg);
  }
  this.disconnect = function() {
    port.disconnect();
  }
  port.onMessage.addListener(function(msg) {
    self.onReceive(msg);
  })
  port.onDisconnect.addListener(function() {
    if (self.onDisconnect) self.onDisconnect();
  })
}

/*
interface RpcPeer {
  invoke(method, args)
  disconnect()
  EVENT onInvoke(method, args)
  EVENT onDisconnect
}
*/
function RpcPeer(messagingPeer) {
  var self = this;
  var pending = {idGen: 0};
  this.invoke = function() {
    var id = ++pending.idGen;
    try {
      messagingPeer.send({type: "request", id: id, args: Array.prototype.slice.call(arguments)});
      return new Promise(function(fulfill, reject) {
        pending[id] = {fulfill: fulfill, reject: reject};
      })
    }
    catch (err) {
      return Promise.reject(err);
    }
  }
  this.disconnect = function() {
    messagingPeer.disconnect();
  }
  messagingPeer.onReceive = function(msg) {
    if (msg.type == "request") {
      Promise.resolve()
        .then(function() {
          return self.onInvoke.apply(self, msg.args);
        })
        .then(function(result) {
          messagingPeer.send({type: "response", id: msg.id, result: result});
        },
        function(err) {
          messagingPeer.send({type: "response", id: msg.id, error: err.message});
        })
    }
    else if (msg.type == "response") {
      if (pending[msg.id]) {
        if (msg.error) pending[msg.id].reject(new Error(msg.error));
        else pending[msg.id].fulfill(msg.result);
        delete pending[msg.id];
      }
      else console.error("Unexpected response.id", msg);
    }
    else console.error("Unexpected message.type", msg);
  }
  messagingPeer.onDisconnect = function() {
    if (self.onDisconnect) self.onDisconnect();
  }
}

function registerMessageListener(name, handlers, accepts) {
  brapi.runtime.onMessage.addListener(
    function(request, sender, sendResponse) {
      if (request.dest == name && (!accepts || accepts(request))) {
        handle(request, sender)
          // The Search browser holds back an answer of nothing, null included, until every page of the extension has answered,
          // and a page kept in memory for the Back button never does.
          .then(res => sendResponse(res == null && inSearchBrowser ? false : res), err => sendResponse({error: errorToJson(err)}))
        return true
      }
    }
  )
  async function handle(request, sender) {
    const handler = handlers[request.method]
    if (!handler) throw new Error("Bad method " + request.method)
    return handler.apply({sender}, request.args)
  }
  // For sendToPage, in the extension's own script world, which the page cannot see. A page script cannot tell the Search
  // browser, since it sees no offscreen API, so every listener is entered.
  ;(globalThis.readAloudPageHandlers = globalThis.readAloudPageHandlers || {})[name] = request => handle(request, {}).catch(err => ({error: errorToJson(err)}))
}

// A question to a page's scripts. The Search browser loses their answers to messages once a page was reloaded, but not the
// result of a script run in the page.
async function sendToPage(tabId, message, frameId) {
  if (!inSearchBrowser) return brapi.tabs.sendMessage(tabId, message, {frameId})
  const [answer] = await brapi.scripting.executeScript({
    target: {tabId, frameIds: frameId ? [frameId] : undefined},
    func: request => globalThis.readAloudPageHandlers && readAloudPageHandlers[request.dest] && readAloudPageHandlers[request.dest](request),
    args: [message],
  })
  return answer ? answer.result : undefined
}

function errorToJson(err) {
  if (err instanceof Error) {
    return {
      name: err.name,
      message: err.message,
      stack: err.stack,
    }
  }
  else {
    return err
  }
}
