// The door to JavaScript: start(callback) once, then send(json). Answers and events arrive as JSON in the callback.
// The callback runs through Node's own thread-safe function, so this works in Electron and in plain Node.
import AppKit
import Foundation

private var door: napi_threadsafe_function?
private let atDoor = NSLock()

private func post(_ j: J) {
    var j = j
    if !JSONSerialization.isValidJSONObject(j) { j = ["id": j["id"] ?? 0, "error": ["code": "failed", "message": "the answer could not be written down"]] }
    guard let data = try? JSONSerialization.data(withJSONObject: j, options: [.withoutEscapingSlashes]), let p = strdup(String(decoding: data, as: UTF8.self)) else { return }
    atDoor.lock(); defer { atDoor.unlock() }
    guard let door else { return free(p) }
    let n = strlen(p); Events.queued(n)
    if napi_call_threadsafe_function(door, p, napi_tsfn_nonblocking) != napi_ok { free(p); Events.queued(-n) }
}

private func text(_ env: napi_env?, _ v: napi_value?) -> String? {
    var n = 0
    guard napi_get_value_string_utf8(env, v, nil, 0, &n) == napi_ok else { return nil }
    var b = [CChar](repeating: 0, count: n + 1)
    guard napi_get_value_string_utf8(env, v, &b, n + 1, &n) == napi_ok else { return nil }
    return String(decoding: b.prefix(n).map { UInt8(bitPattern: $0) }, as: UTF8.self)
}

private func answer(_ id: Int, _ call: Call?, _ r: Result<J, Error>) {
    switch r {
    case .success(let v): post(["id": id, "result": v])
    case .failure(let e):
        let f = e as? Fault ?? Fault.failed("\(e.localizedDescription)")
        if call?.sent == true { post(["id": id, "result": ["status": "unsure", "code": f.code, "message": f.message]]) }
        else {
            var j: J = ["code": f.code, "message": f.message]; j["titles"] = f.titles
            post(["id": id, "error": j])
        }
    }
}

private func receive(_ json: String) {
    guard let m = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? J, let id = m["id"] as? Int, let name = m["name"] as? String else { return }
    let call = Call(id: id, name: name, p: Params(m["args"] as? J ?? [:]), limitMs: m["limitMs"] as? Int ?? 5000, turn: (m["turn"] as? NSNumber)?.uint64Value)
    guard let r = routes[name] else { return answer(id, nil, .failure(Fault.bad("unknown function '\(name)'"))) }
    do {
        guard let lane = try r.lane(call) else { return answer(id, call, Result { try r.run(call) }) }
        lane.async {
            // A text that comes too late has to be known to the program's own line, before its input is ended. And nothing ever keeps the watching on.
            if call.left == 0, name != "program.write", name != "watch.stop" { return answer(id, call, .failure(Fault.timeout("the app is still busy with an earlier request"))) }
            autoreleasepool { answer(id, call, Result { try r.run(call) }) }
        }
    } catch { answer(id, call, .failure(error)) }
}

@_cdecl("napi_register_module_v1")
public func register(_ env: napi_env, _ exports: napi_value) -> napi_value? {
    var start: napi_value?, send: napi_value?
    napi_create_function(env, "start", 5, { env, info in
        var argc = 1, argv: napi_value?, name: napi_value?
        napi_get_cb_info(env, info, &argc, &argv, nil, nil)
        if door != nil { napi_throw_error(env, nil, "the Mac library is already started"); return nil }
        napi_create_string_utf8(env, "isaac", 5, &name)
        let ok = napi_create_threadsafe_function(env, argv, nil, name, 0, 1, nil, nil, nil, { env, callback, _, data in
            guard let data else { return }
            let p = data.assumingMemoryBound(to: CChar.self), n = strlen(p); defer { free(p); Events.queued(-n) }
            guard let env, let callback else { return }
            var this: napi_value?, s: napi_value?
            napi_get_undefined(env, &this)
            napi_create_string_utf8(env, p, n, &s)
            var args = [s]
            napi_call_function(env, this, callback, 1, &args, nil)
        }, &door)
        guard ok == napi_ok, door != nil else { napi_throw_type_error(env, nil, "start needs a function"); return nil }
        napi_unref_threadsafe_function(env, door)          // waiting for events does not keep the program alive
        // Node skips its own hook when a program ends itself, and the system's comes in both cases.
        napi_add_env_cleanup_hook(env, { _ in Halt.close(); atDoor.lock(); door = nil; atDoor.unlock() }, nil)
        atexit { Halt.close() }
        Events.send = post
        AX.prepare()
        return nil
    }, nil, &start)
    napi_create_function(env, "send", 4, { env, info in
        var argc = 1, argv: napi_value?
        napi_get_cb_info(env, info, &argc, &argv, nil, nil)
        if let s = text(env, argv) { receive(s) } else { napi_throw_type_error(env, nil, "send needs a text") }
        return nil
    }, nil, &send)
    napi_set_named_property(env, exports, "start", start)
    napi_set_named_property(env, exports, "send", send)
    return exports
}
