import Foundation

/// Accumulates where one search spends its time, for `AgentRequest.profile`.
///
/// Phases are summed by name (milliseconds and counts) in first-seen order;
/// counters are count-only facts that take no time of their own; arms
/// record one entry per index range a search walks. Nothing here holds
/// message text, contact names or handles: only names, counts and timings.
final class SearchProfiler {
    private var order: [String] = []
    private var totals: [String: (milliseconds: Double, count: Int?)] = [:]
    private(set) var counters: [String: Int] = [:]
    private var armOrder: [String] = []
    private var armTotals: [String: ArmProfile] = [:]
    private(set) var rowsDecoded = 0
    private(set) var attributedBodyBytes = 0
    private let clock = ContinuousClock()

    /// Runs `body`, adding its duration (and `count`, when given) to `phase`.
    func measure<T>(_ phase: String, count: Int? = nil, _ body: () throws -> T) rethrows -> T {
        let start = clock.now
        defer { add(phase, milliseconds: (clock.now - start).milliseconds, count: count) }
        return try body()
    }

    /// Adds a duration measured elsewhere to `phase`.
    func add(_ phase: String, milliseconds: Double, count: Int? = nil) {
        if totals[phase] == nil { order.append(phase) }
        var entry = totals[phase] ?? (0, nil)
        entry.milliseconds += milliseconds
        if let count { entry.count = (entry.count ?? 0) + count }
        totals[phase] = entry
    }

    /// Adds `n` to the count-only counter `name`.
    func count(_ name: String, _ n: Int) {
        counters[name, default: 0] += n
    }

    /// Runs one query against the arm `label`, timing it into "sql" and
    /// the arm's entry. The arm's first query also records its EXPLAIN
    /// QUERY PLAN lines, from `explain` (timed as "explain").
    func measureArm<Row>(
        _ label: String, explain: () throws -> [String], _ query: () throws -> [Row]
    ) rethrows -> [Row] {
        let plan = armTotals[label] == nil ? try measure("explain", explain) : []
        let start = clock.now
        let rows = try query()
        let elapsed = (clock.now - start).milliseconds
        add("sql", milliseconds: elapsed, count: 1)
        if var arm = armTotals[label] {
            arm.queries += 1
            arm.rowsFetched += rows.count
            arm.milliseconds += elapsed
            armTotals[label] = arm
        } else {
            armOrder.append(label)
            armTotals[label] = ArmProfile(
                label: label, queries: 1, rowsFetched: rows.count, milliseconds: elapsed, plan: plan)
        }
        return rows
    }

    func recordDecode(bytes: Int) {
        rowsDecoded += 1
        attributedBodyBytes += bytes
    }

    var phases: [PhaseTiming] {
        order.map { PhaseTiming(name: $0, milliseconds: totals[$0]?.milliseconds ?? 0, count: totals[$0]?.count) }
    }

    var arms: [ArmProfile] { armOrder.compactMap { armTotals[$0] } }
}

extension Optional where Wrapped == SearchProfiler {
    /// Times `body` when there is a profiler; otherwise just runs it.
    func measure<T>(_ phase: String, count: Int? = nil, _ body: () throws -> T) rethrows -> T {
        guard let profiler = self else { return try body() }
        return try profiler.measure(phase, count: count, body)
    }

    /// `measureArm` when there is a profiler; otherwise just runs `query`.
    func measureArm<Row>(
        _ label: @autoclosure () -> String, explain: () throws -> [String], _ query: () throws -> [Row]
    ) rethrows -> [Row] {
        guard let profiler = self else { return try query() }
        return try profiler.measureArm(label(), explain: explain, query)
    }

    func count(_ name: String, _ n: Int) { self?.count(name, n) }
    func recordDecode(bytes: Int) { self?.recordDecode(bytes: bytes) }
}
