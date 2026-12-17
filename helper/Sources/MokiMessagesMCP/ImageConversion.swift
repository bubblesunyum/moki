import CoreGraphics
import Foundation
import ImageIO
import MokiMessages
import UniformTypeIdentifiers

// Image conversion for the MCP server and `save --jpeg`, client-side
// only: untrusted image bytes are never parsed in the agent process that
// holds Full Disk Access.
//
// One decode per conversion: the thumbnail path decodes the source
// (HEIC included), applies the orientation, and caps the longest side —
// and every smaller size is derived from that one CGImage, never by
// decoding the source again. The JPEG destination is written with no
// properties (besides the lossy quality knob), so GPS and every other
// metadata item are dropped rather than copied.

/// Longest side of an image shown to a model: Claude desktop refuses
/// tool results over about 1 MB, and 1568 px is what models read well.
public let mcpMaxImagePixelSize = 1568

/// Largest JPEG returned in a tool result, in bytes.
public let mcpMaxImageBytes = 700 * 1024

/// Whether an attachment's declared type says image: its uti conforming
/// to `image` in UniformTypeIdentifiers, or an `image/*` mime type (the
/// mime string has no UTType constructor; the prefix is the evidence, and
/// the conversion still verifies the bytes before converting).
public func isImageAttachment(_ info: AttachmentInfo) -> Bool {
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
/// meaning "not an image ImageIO knows". This is `save --jpeg`'s form,
/// unchanged: one decode, one encode at the default quality.
public func jpegDataIfImage(_ data: Data) -> Data? {
    guard let image = decodedThumbnail(data, maxPixelSize: 2048) else { return nil }
    return encodeJPEG(image, quality: nil)
}

/// The JPEG form of `data` sized for a model-facing tool result: longest
/// side at most `mcpMaxImagePixelSize`, stepping the lossy quality down
/// and then the pixel size down until the JPEG is at most
/// `mcpMaxImageBytes`. The source is decoded once at the largest size;
/// smaller sizes are drawn from that image. Nil when the bytes are not
/// a readable image — and never an over-cap image: when nothing fits
/// the cap, nil is what comes back.
public func jpegDataForDisplay(_ data: Data) -> Data? {
    guard let decoded = decodedThumbnail(data, maxPixelSize: mcpMaxImagePixelSize) else {
        return nil
    }
    let qualities: [Double] = [0.85, 0.7, 0.55, 0.4, 0.25]
    var current = decoded
    // The size floor only stops the stepping down: an image that starts
    // smaller than it still gets its one round of encodes.
    repeat {
        for quality in qualities {
            guard let encoded = encodeJPEG(current, quality: quality) else { return nil }
            if encoded.count <= mcpMaxImageBytes { return encoded }
        }
        let nextSide = max(current.width, current.height) * 3 / 4
        guard let smaller = resized(current, maxPixelSize: nextSide) else { return nil }
        current = smaller
    } while max(current.width, current.height) >= 128
    return nil
}

/// The one decode: the source as a thumbnail — orientation applied,
/// longest side capped — or nil when the bytes are not a readable image
/// within the pixel budget. The budget check runs on the claimed size
/// first, because the decode allocates the full frame before scaling
/// and a small file can claim any size.
private func decodedThumbnail(_ data: Data, maxPixelSize: Int) -> CGImage? {
    guard !data.isEmpty,
        let source = CGImageSourceCreateWithData(data as CFData, nil),
        CGImageSourceGetCount(source) > 0,
        let type = CGImageSourceGetType(source),
        UTType(type as String)?.conforms(to: .image) == true
    else { return nil }
    let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
    guard let width = properties?[kCGImagePropertyPixelWidth] as? Int,
        let height = properties?[kCGImagePropertyPixelHeight] as? Int,
        width > 0, height > 0, width <= maxImagePixels / height
    else { return nil }
    let options = [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: maxPixelSize,
    ] as CFDictionary
    return CGImageSourceCreateThumbnailAtIndex(source, 0, options)
}

/// `image` redrawn with its longest side at most `maxPixelSize` (itself
/// when already within it). Drawing from the decoded image — not from
/// the source bytes — is what keeps the display ladder to one decode.
private func resized(_ image: CGImage, maxPixelSize: Int) -> CGImage? {
    let longest = max(image.width, image.height)
    guard longest > maxPixelSize, maxPixelSize > 0 else { return image }
    let scale = Double(maxPixelSize) / Double(longest)
    let width = max(1, Int(Double(image.width) * scale))
    let height = max(1, Int(Double(image.height) * scale))
    // Always an RGB context: it accepts a source of any color space
    // (grayscale and CMYK thumbnails included) and converts on draw.
    let space = CGColorSpaceCreateDeviceRGB()
    guard let context = CGContext(
        data: nil, width: width, height: height, bitsPerComponent: 8,
        bytesPerRow: 0, space: space,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
    else { return nil }
    context.interpolationQuality = .high
    context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
    return context.makeImage()
}

/// JPEG bytes for one image. No metadata properties are passed, so
/// nothing (GPS above all) is copied from the source.
private func encodeJPEG(_ image: CGImage, quality: Double?) -> Data? {
    let out = NSMutableData()
    guard let destination = CGImageDestinationCreateWithData(
        out as CFMutableData, UTType.jpeg.identifier as CFString, 1, nil)
    else { return nil }
    var properties: CFDictionary?
    if let quality {
        properties = [kCGImageDestinationLossyCompressionQuality: quality] as CFDictionary
    }
    CGImageDestinationAddImage(destination, image, properties)
    guard CGImageDestinationFinalize(destination) else { return nil }
    return out as Data
}
