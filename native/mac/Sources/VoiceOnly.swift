// Takes all sound but voices out of the microphone's sound, with the Mac's own voice isolation. In memory only.
import AudioToolbox
import Foundation

/// One stream of mono sound. What comes back is 66 ms behind, measured at 16,000 samples a second. Not for two threads at once.
final class VoiceOnly {
    static let most = 4096
    private let unit: AudioUnit
    private let input = UnsafeMutablePointer<Float>.allocate(capacity: VoiceOnly.most)
    private var at = 0.0

    init?(rate: Double) {
        var what = AudioComponentDescription(componentType: kAudioUnitType_Effect, componentSubType: kAudioUnitSubType_AUSoundIsolation, componentManufacturer: kAudioUnitManufacturer_Apple, componentFlags: 0, componentFlagsMask: 0)
        var made: AudioUnit?
        guard let part = AudioComponentFindNext(nil, &what), AudioComponentInstanceNew(part, &made) == noErr, let made else { return nil }
        unit = made
        var form = AudioStreamBasicDescription(mSampleRate: rate, mFormatID: kAudioFormatLinearPCM, mFormatFlags: kAudioFormatFlagsNativeFloatPacked | kAudioFormatFlagIsNonInterleaved, mBytesPerPacket: 4, mFramesPerPacket: 1, mBytesPerFrame: 4, mChannelsPerFrame: 1, mBitsPerChannel: 32, mReserved: 0)
        var frames = UInt32(VoiceOnly.most)
        // Unretained: the unit is disposed of in deinit, so it never asks later than that.
        var source = AURenderCallbackStruct(inputProc: { me, _, _, _, n, list in
            guard let list, Int(n) <= VoiceOnly.most, let to = UnsafeMutableAudioBufferListPointer(list)[0].mData else { return kAudio_ParamError }
            memcpy(to, Unmanaged<VoiceOnly>.fromOpaque(me).takeUnretainedValue().input, Int(n) * 4)
            return noErr
        }, inputProcRefCon: Unmanaged.passUnretained(self).toOpaque())
        let size = UInt32(MemoryLayout.size(ofValue: form)), all = kAudioUnitScope_Global
        let answers = [
            AudioUnitSetProperty(unit, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Input, 0, &form, size),
            AudioUnitSetProperty(unit, kAudioUnitProperty_StreamFormat, kAudioUnitScope_Output, 0, &form, size),
            AudioUnitSetProperty(unit, kAudioUnitProperty_MaximumFramesPerSlice, all, 0, &frames, 4),
            AudioUnitSetProperty(unit, kAudioUnitProperty_SetRenderCallback, kAudioUnitScope_Input, 0, &source, UInt32(MemoryLayout.size(ofValue: source))),
            AudioUnitSetParameter(unit, AudioUnitParameterID(kAUSoundIsolationParam_WetDryMixPercent), all, 0, 100, 0),
            AudioUnitSetParameter(unit, AudioUnitParameterID(kAUSoundIsolationParam_SoundToIsolate), all, 0, Float(kAUSoundIsolationSoundType_Voice), 0),
            AudioUnitInitialize(unit),
        ]
        guard answers.allSatisfy({ $0 == noErr }) else { return nil }
    }
    deinit { AudioUnitUninitialize(unit); AudioComponentInstanceDispose(unit); input.deallocate() }

    /// Replaces the sound by the voices in it. false: it is unchanged.
    func clean(_ sound: UnsafeMutableBufferPointer<Int16>) -> Bool {
        let n = sound.count
        guard n > 0, n <= VoiceOnly.most else { return false }
        for i in 0..<n { input[i] = Float(sound[i]) / 32768 }
        var time = AudioTimeStamp(), flags = AudioUnitRenderActionFlags()
        time.mSampleTime = at; time.mFlags = .sampleTimeValid; at += Double(n)
        // Without a buffer of ours the unit answers in one of its own.
        var list = AudioBufferList(mNumberBuffers: 1, mBuffers: AudioBuffer(mNumberChannels: 1, mDataByteSize: UInt32(n * 4), mData: nil))
        guard AudioUnitRender(unit, &flags, &time, 0, UInt32(n), &list) == noErr, let out = list.mBuffers.mData?.assumingMemoryBound(to: Float.self) else { return false }
        for i in 0..<n { sound[i] = Int16(max(-32768, min(32767, out[i] * 32768))) }
        return true
    }
}
