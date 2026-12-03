#import <Foundation/Foundation.h>
#import <React/RCTBridgeModule.h>
#import <React/RCTInvalidating.h>

static const NSUInteger NarsilSnapshotReadLimit = 64 * 1024;

@interface NarsilDownload : NSObject <NSURLSessionDataDelegate>
- (void)start:(NSURLRequest *)request resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject;
- (void)read:(NSUInteger)limit resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject;
- (void)cancel;
@end

@implementation NarsilDownload {
  NSCondition *_condition;
  NSURLSessionDataTask *_task;
  RCTPromiseResolveBlock _opened;
  RCTPromiseRejectBlock _openFailed;
  RCTPromiseResolveBlock _reader;
  RCTPromiseRejectBlock _readFailed;
  NSUInteger _limit;
  BOOL _finished;
  NSError *_error;
}

- (void)start:(NSURLRequest *)request resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  _condition = [NSCondition new];
  _opened = [resolve copy];
  _openFailed = [reject copy];
  NSURLSessionConfiguration *configuration = [NSURLSessionConfiguration ephemeralSessionConfiguration];
  configuration.URLCache = nil;
  NSOperationQueue *queue = [NSOperationQueue new];
  queue.maxConcurrentOperationCount = 1;
  NSURLSession *session = [NSURLSession sessionWithConfiguration:configuration delegate:self delegateQueue:queue];
  _task = [session dataTaskWithRequest:request];
  [_task resume];
}

- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)task
    didReceiveResponse:(NSURLResponse *)response completionHandler:(void (^)(NSURLSessionResponseDisposition))completion {
  [_condition lock];
  RCTPromiseResolveBlock opened = _opened;
  _opened = nil;
  _openFailed = nil;
  BOOL cancelled = _finished;
  [_condition unlock];
  if (opened) {
    NSHTTPURLResponse *http = (NSHTTPURLResponse *)response;
    opened(@{@"status": @(http.statusCode), @"headers": http.allHeaderFields});
  }
  completion(cancelled ? NSURLSessionResponseCancel : NSURLSessionResponseAllow);
}

- (void)URLSession:(NSURLSession *)session dataTask:(NSURLSessionDataTask *)task didReceiveData:(NSData *)data {
  NSUInteger offset = 0;
  [task suspend];
  [_condition lock];
  while (offset < data.length && !_finished) {
    while (!_reader && !_finished) [_condition wait];
    if (_finished) break;
    NSUInteger length = MIN(data.length - offset, _limit);
    RCTPromiseResolveBlock reader = _reader;
    _reader = nil;
    _readFailed = nil;
    [_condition unlock];
    NSData *part = [data subdataWithRange:NSMakeRange(offset, length)];
    reader([part base64EncodedStringWithOptions:0]);
    offset += length;
    [_condition lock];
  }
  if (!_finished) [task resume];
  [_condition unlock];
}

- (void)finish:(NSError *)error {
  [_condition lock];
  if (_finished) {
    [_condition unlock];
    return;
  }
  _finished = YES;
  _error = error;
  RCTPromiseRejectBlock openFailed = _openFailed;
  RCTPromiseResolveBlock reader = _reader;
  RCTPromiseRejectBlock readFailed = _readFailed;
  _opened = nil;
  _openFailed = nil;
  _reader = nil;
  _readFailed = nil;
  [_condition broadcast];
  [_condition unlock];
  if (openFailed) openFailed(@"EIO", @"The snapshot request ended before its headers", error);
  if (error && readFailed) readFailed(@"EIO", error.localizedDescription, error);
  else if (reader) reader(nil);
}

- (void)URLSession:(NSURLSession *)session task:(NSURLSessionTask *)task didCompleteWithError:(NSError *)error {
  [self finish:error];
  [session finishTasksAndInvalidate];
}

- (void)read:(NSUInteger)limit resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject {
  [_condition lock];
  if (_finished) {
    NSError *error = _error;
    [_condition unlock];
    if (error) reject(@"EIO", error.localizedDescription, error);
    else resolve(nil);
    return;
  }
  if (_reader || limit == 0 || limit > NarsilSnapshotReadLimit) {
    [_condition unlock];
    reject(@"EINVAL", @"The snapshot read size or pending read is invalid", nil);
    return;
  }
  _limit = limit;
  _reader = [resolve copy];
  _readFailed = [reject copy];
  [_condition signal];
  [_condition unlock];
}

- (void)cancel {
  [self finish:[NSError errorWithDomain:NSURLErrorDomain code:NSURLErrorCancelled userInfo:nil]];
  [_task cancel];
}
@end

@interface NarsilSnapshotNetwork : NSObject <RCTBridgeModule, RCTInvalidating>
@end

@implementation NarsilSnapshotNetwork {
  NSMutableDictionary<NSString *, NarsilDownload *> *_downloads;
}
RCT_EXPORT_MODULE()

+ (BOOL)requiresMainQueueSetup { return NO; }

RCT_EXPORT_METHOD(open:(NSString *)key url:(NSString *)address headers:(NSDictionary *)headers
                  resolve:(RCTPromiseResolveBlock)resolve reject:(RCTPromiseRejectBlock)reject) {
  NSURL *url = [NSURL URLWithString:address];
  if (!([url.scheme.lowercaseString isEqual:@"https"] || [url.scheme.lowercaseString isEqual:@"http"])) {
    reject(@"EINVAL", @"The snapshot needs an HTTP or HTTPS address", nil);
    return;
  }
  NSMutableURLRequest *request = [NSMutableURLRequest requestWithURL:url];
  request.allHTTPHeaderFields = headers;
  [request setValue:@"identity" forHTTPHeaderField:@"Accept-Encoding"];
  @synchronized (self) {
    if (!_downloads) _downloads = [NSMutableDictionary new];
    if (_downloads[key]) {
      reject(@"EINVAL", @"The snapshot request is already open", nil);
      return;
    }
    NarsilDownload *download = [NarsilDownload new];
    _downloads[key] = download;
    [download start:request resolve:resolve reject:reject];
  }
}

RCT_EXPORT_METHOD(read:(NSString *)key bytes:(NSUInteger)bytes resolve:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject) {
  NarsilDownload *download;
  @synchronized (self) { download = _downloads[key]; }
  if (download) [download read:bytes resolve:resolve reject:reject];
  else reject(@"ECANCELED", @"The snapshot request was cancelled", nil);
}

RCT_EXPORT_METHOD(cancel:(NSString *)key) {
  @synchronized (self) {
    [_downloads[key] cancel];
    [_downloads removeObjectForKey:key];
  }
}

- (void)invalidate {
  @synchronized (self) {
    for (NarsilDownload *download in _downloads.allValues) [download cancel];
    [_downloads removeAllObjects];
  }
}
@end
