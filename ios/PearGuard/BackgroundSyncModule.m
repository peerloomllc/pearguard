#import <React/RCTBridgeModule.h>
#import <React/RCTEventEmitter.h>

@interface RCT_EXTERN_MODULE(PearGuardBGSync, RCTEventEmitter)
RCT_EXTERN_METHOD(checkPendingBGSync:(RCTPromiseResolveBlock)resolve
                  reject:(RCTPromiseRejectBlock)reject)
RCT_EXTERN_METHOD(completeBGSync:(NSNumber *)success)
@end
