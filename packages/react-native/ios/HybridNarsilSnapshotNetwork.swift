import Foundation
import NitroModules

private let maximumReadBytes = 64 * 1024

private final class SnapshotRead {
  let promise = Promise<Variant_NullType_ArrayBuffer>()
  let buffer: ArrayBuffer
  var count = 0

  init(limit: Int) {
    buffer = ArrayBuffer.allocate(size: limit)
  }

  func append(_ data: Data, from offset: Int) -> Int {
    let length = min(data.count - offset, buffer.size - count)
    let start = data.startIndex + offset
    data.copyBytes(to: buffer.data.advanced(by: count), from: start..<(start + length))
    count += length
    return length
  }

  func deliver() {
    if count == 0 {
      promise.resolve(withResult: .first(.null))
    } else if count == buffer.size {
      promise.resolve(withResult: .second(buffer))
    } else {
      promise.resolve(withResult: .second(ArrayBuffer.copy(of: buffer.data, size: count)))
    }
  }
}

private final class SnapshotDownload: NSObject, URLSessionDataDelegate, @unchecked Sendable {
  private let condition = NSCondition()
  private var opening: Promise<SnapshotResponse>?
  private var pending: SnapshotRead?
  private var task: URLSessionDataTask?
  private var finished = false
  private var failure: Error?

  func start(_ request: URLRequest) -> Promise<SnapshotResponse> {
    let promise = Promise<SnapshotResponse>()
    let configuration = URLSessionConfiguration.ephemeral
    configuration.urlCache = nil
    let queue = OperationQueue()
    queue.maxConcurrentOperationCount = 1
    let session = URLSession(configuration: configuration, delegate: self, delegateQueue: queue)
    let task = session.dataTask(with: request)
    condition.lock()
    opening = promise
    self.task = task
    condition.unlock()
    task.resume()
    return promise
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                  completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
    guard let http = response as? HTTPURLResponse else {
      finish(URLError(.badServerResponse))
      completionHandler(.cancel)
      return
    }
    condition.lock()
    let opened = opening
    opening = nil
    let cancelled = finished
    condition.unlock()
    var headers: [String: String] = [:]
    for (field, value) in http.allHeaderFields {
      if let key = field as? String { headers[key] = String(describing: value) }
    }
    opened?.resolve(withResult: SnapshotResponse(status: Double(http.statusCode), headers: headers))
    completionHandler(cancelled ? .cancel : .allow)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    var offset = 0
    condition.lock()
    while offset < data.count && !finished {
      if pending == nil {
        dataTask.suspend()
        while pending == nil && !finished { condition.wait() }
        if !finished { dataTask.resume() }
      }
      guard let read = pending else { break }
      offset += read.append(data, from: offset)
      if read.count == read.buffer.size {
        pending = nil
        condition.unlock()
        read.deliver()
        condition.lock()
      }
    }
    condition.unlock()
  }

  func read(limit: Int) throws -> Promise<Variant_NullType_ArrayBuffer> {
    condition.lock()
    defer { condition.unlock() }
    if let failure { throw failure }
    if finished { return .resolved(withResult: .first(.null)) }
    guard pending == nil else { throw RuntimeError.error(withMessage: "A snapshot read is pending") }
    let read = SnapshotRead(limit: limit)
    pending = read
    condition.signal()
    return read.promise
  }

  private func finish(_ error: Error?) {
    condition.lock()
    guard !finished else {
      condition.unlock()
      return
    }
    finished = true
    failure = error
    let opened = opening
    let read = pending
    pending = nil
    opening = nil
    condition.broadcast()
    condition.unlock()
    opened?.reject(withError: error ?? URLError(.badServerResponse))
    if let read {
      if let error, read.count == 0 { read.promise.reject(withError: error) }
      else { read.deliver() }
    }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    finish(error)
    session.finishTasksAndInvalidate()
  }

  func cancel() {
    finish(URLError(.cancelled))
    task?.cancel()
  }
}

final class HybridNarsilSnapshotNetwork: HybridNarsilSnapshotNetworkSpec {
  private let lock = NSLock()
  private var downloads: [String: SnapshotDownload] = [:]

  func open(id: String, url: String, headers: [String: String]) throws -> Promise<SnapshotResponse> {
    guard let address = URL(string: url), let scheme = address.scheme?.lowercased(),
          ["http", "https"].contains(scheme), address.host != nil else { throw URLError(.badURL) }
    var request = URLRequest(url: address)
    request.allHTTPHeaderFields = headers
    request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
    lock.lock()
    defer { lock.unlock() }
    guard downloads[id] == nil else { throw RuntimeError.error(withMessage: "The snapshot request is already open") }
    let download = SnapshotDownload()
    downloads[id] = download
    return download.start(request)
  }

  func read(id: String, bytes: Double) throws -> Promise<Variant_NullType_ArrayBuffer> {
    guard let limit = Int(exactly: bytes), (1...maximumReadBytes).contains(limit) else {
      throw RuntimeError.error(withMessage: "The snapshot read size is invalid")
    }
    lock.lock()
    let download = downloads[id]
    lock.unlock()
    guard let download else { throw URLError(.cancelled) }
    return try download.read(limit: limit)
  }

  func cancel(id: String) {
    lock.lock()
    let download = downloads.removeValue(forKey: id)
    lock.unlock()
    download?.cancel()
  }

  func dispose() {
    lock.lock()
    let active = downloads
    downloads.removeAll()
    lock.unlock()
    for download in active.values { download.cancel() }
  }

  deinit { dispose() }
}
