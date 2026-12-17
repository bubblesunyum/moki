import CoreGraphics
import Foundation
import ImageIO
import MokiMessages
import UniformTypeIdentifiers

// Image conversion for `save --jpeg`, CLI-side only: untrusted image bytes
// are never parsed in the agent process that holds Full Disk Access.
//
// The thumbnail path does the work in one step — it decodes the source
// (HEIC included), applies the orientation, and caps the longest side —
// and the JPEG destination is written with no properties at all, so GPS
// and every other metadata item are dropped rather than copied.

/// Whether an attachment's declared type says image: its uti conforming
/// to `image` in UniformTypeIdentifiers, or an `image/*` mime type (the
/// mime string has no UTType constructor; the prefix is the evidence, and
/// `jpegDataIfImage` still verifies the bytes before converting).
func isImageAttachment(_ info: AttachmentInfo) -> Bool {
    if let uti = info.uti, let type = UTType(uti), type.conforms(to: .image) {
        return true
    }
    if let mime = info.mimeType?.lowercased(), mime.hasPrefix("image/") {
        return true
    }
    return false
}

/// Largest image decoded: 200 megapixels, well past any phone camera.
private let maxImagePixels = 200_000_000

/// The JPEG form of `data` when ImageIO can read it as an image — longest
/// side at most 2048 px, orientation applied, no metadata — else nil,
/// meaning "not an image ImageIO knows; save the bytes as they are".
func jpegDataIfImage(_ data: Data) -> Data? {
    guard !data.isEmpty,
        let source = CGImageSourceCreateWithData(data as CFData, nil),
        CGImageSourceGetCount(source) > 0,
        let type = CGImageSourceGetType(source),
        UTType(type as String)?.conforms(to: .image) == true
    else { return nil }
    // The decode allocates the full frame before scaling, and a small file can
    // claim any size, so check the claimed size first.
    let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
    guard let width = properties?[kCGImagePropertyPixelWidth] as? Int,
        let height = properties?[kCGImagePropertyPixelHeight] as? Int,
        width > 0, height > 0, width <= maxImagePixels / height
    else { return nil }
    let options = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: 2048,
    ] as CFDictionary
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options) else {
        return nil
    }
    let out = NSMutableData()
    guard let destination = CGImageDestinationCreateWithData(
        out as CFMutableData, UTType.jpeg.identifier as CFString, 1, nil)
    else { return nil }
    CGImageDestinationAddImage(destination, image, nil)
    guard CGImageDestinationFinalize(destination) else { return nil }
    return out as Data
}
