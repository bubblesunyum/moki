import Foundation

/// Conversion between `message.date` values and `Date`.
///
/// On modern macOS the column holds nanoseconds since 2001-01-01 UTC
/// (Core Data epoch); very old rows hold seconds in the same column.
/// Values with magnitude below 1e11 are seconds, everything else is
/// nanoseconds.
enum AppleTime {
    /// Unix timestamp of 2001-01-01T00:00:00Z.
    static let epochOffset: Double = 978_307_200

    /// Magnitude below which a `message.date` value is seconds, not nanoseconds.
    static let secondsThreshold: Int64 = 100_000_000_000

    static func date(fromAppleValue value: Int64) -> Date {
        if value > -secondsThreshold, value < secondsThreshold {
            return Date(timeIntervalSince1970: Double(value) + epochOffset)
        }
        return Date(timeIntervalSince1970: Double(value) / 1_000_000_000 + epochOffset)
    }

    /// Bounds for SQL comparisons against `message.date` (nanosecond scale).
    static func appleNanoseconds(from date: Date) -> Int64 {
        Int64((date.timeIntervalSince1970 - epochOffset) * 1_000_000_000)
    }
}
