import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import 'compass_service.dart';
import 'l10n.dart';
import 'prayer_math.dart';
import 'store.dart';
import 'system_bridge.dart';

const _emerald = Color(0xFF0F4C3A);
const _emeraldBright = Color(0xFF4ADE80);
const _gold = Color(0xFFC5A059);

/// Offline Prayer Times & Working Qibla Compass screen.
class PrayerQiblaPage extends StatefulWidget {
  const PrayerQiblaPage({
    super.key,
    required this.store,
    this.compassStream,
    this.clock,
  });

  final SijdaStore store;
  final Stream<CompassSample>? compassStream;
  final DateTime Function()? clock;

  @override
  State<PrayerQiblaPage> createState() => _PrayerQiblaPageState();
}

class _PrayerQiblaPageState extends State<PrayerQiblaPage> {
  StreamSubscription<CompassSample>? _compassSub;
  CompassSample? _liveSample;
  double _previewHeading = 0.0;
  bool _wasAligned = false;
  late DateTime _selectedDate = _today();

  DateTime _now() => (widget.clock ?? DateTime.now)();

  DateTime _today() {
    final now = _now();
    return DateTime(now.year, now.month, now.day);
  }

  @override
  void initState() {
    super.initState();
    _subscribeCompass();
  }

  @override
  void didUpdateWidget(covariant PrayerQiblaPage oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.compassStream != widget.compassStream) {
      _compassSub?.cancel();
      _subscribeCompass();
    }
  }

  void _subscribeCompass() {
    final stream = widget.compassStream ?? watchCompassHeading();
    _compassSub = stream.listen((sample) {
      if (!mounted) return;
      final loc = widget.store.resolvedLocation;
      final qibla = calculateQibla(loc.latitude, loc.longitude);
      final aligned = qibla.shortestTurnDegrees(sample.headingDegrees).abs() <= 5.0;
      if (aligned && !_wasAligned) {
        HapticFeedback.selectionClick();
      }
      _wasAligned = aligned;
      setState(() => _liveSample = sample);
    });
  }

  @override
  void dispose() {
    _compassSub?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final store = widget.store;
    final l10n = SijdaL10n(store.language);
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final accent = isDark ? _emeraldBright : _emerald;
    final gold = isDark ? const Color(0xFFE5C378) : _gold;
    final muted = isDark ? const Color(0xFFA7BDB2) : const Color(0xFF5A6B63);

    final location = store.resolvedLocation;
    final method = CalculationMethod.fromId(store.calcMethod);
    final now = _now();
    final times = calculatePrayerTimes(
      date: _selectedDate,
      latitude: location.latitude,
      longitude: location.longitude,
      timeZoneHours: location.timeZoneHours,
      method: method,
      asrShadowFactor: store.asrShadowFactor,
    );
    final todayTimes = calculatePrayerTimes(
      date: now,
      latitude: location.latitude,
      longitude: location.longitude,
      timeZoneHours: location.timeZoneHours,
      method: method,
      asrShadowFactor: store.asrShadowFactor,
    );
    final next = todayTimes.nextPrayer(now);
    final nextCountdown = formatCountdown(next.$2.difference(now));
    final qibla = calculateQibla(location.latitude, location.longitude);

    final heading = _liveSample?.headingDegrees ?? _previewHeading;
    final turnDeg = qibla.shortestTurnDegrees(heading);
    final aligned = turnDeg.abs() <= 5.0;
    final hasLiveCompass = _liveSample != null;
    final isToday =
        _selectedDate.year == now.year &&
        _selectedDate.month == now.month &&
        _selectedDate.day == now.day;
    final hijri = gregorianToHijri(
      _selectedDate,
      dayOffset: store.hijriOffsetDays,
    );
    final hijriLabel = l10n.isRtl
        ? '${hijri.day} ${hijri.monthNameAr} ${hijri.year} هـ'
        : '${hijri.day} ${hijri.monthNameEn} ${hijri.year} AH';
    final loggedCount = store.loggedCountForDate(_selectedDate);

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.only(bottom: 16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                l10n.t('prayerQiblaTitle'),
                style: Theme.of(context).textTheme.headlineMedium?.copyWith(
                  fontWeight: FontWeight.w700,
                  color: accent,
                ),
              ),
              const SizedBox(height: 4),
              Text(
                l10n.t('homePrayerSub'),
                style: Theme.of(context).textTheme.bodyLarge?.copyWith(color: muted),
              ),
            ],
          ),
        ),
        // Next Prayer Banner
        Container(
          padding: const EdgeInsets.all(18),
          decoration: BoxDecoration(
            gradient: const LinearGradient(
              begin: Alignment.topLeft,
              end: Alignment.bottomRight,
              colors: [_emerald, Color(0xFF165B47)],
            ),
            borderRadius: BorderRadius.circular(18),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Wrap(
                alignment: WrapAlignment.spaceBetween,
                crossAxisAlignment: WrapCrossAlignment.center,
                spacing: 8,
                runSpacing: 6,
                children: [
                  Text(
                    '${l10n.t('nextPrayer')}: ${l10n.prayerName(next.$1)}',
                    style: const TextStyle(
                      color: Color(0xFFE5C378),
                      fontWeight: FontWeight.w700,
                      fontSize: 13,
                    ),
                  ),
                  TextButton.icon(
                    key: const Key('prayer-settings-button'),
                    style: TextButton.styleFrom(
                      foregroundColor: Colors.white,
                      backgroundColor: Colors.white.withValues(alpha: 0.14),
                      padding: const EdgeInsets.symmetric(
                        horizontal: 10,
                        vertical: 4,
                      ),
                      minimumSize: Size.zero,
                      tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                    ),
                    onPressed: () => _openSettings(context, store),
                    icon: const Icon(Icons.location_on_outlined, size: 16),
                    label: Text(
                      l10n.t('cityMethodBtn'),
                      style: const TextStyle(fontSize: 12),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Wrap(
                crossAxisAlignment: WrapCrossAlignment.center,
                spacing: 10,
                runSpacing: 4,
                children: [
                  Text(
                    formatPrayerClock(next.$2, use24Hour: store.use24Hour),
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 28,
                      fontWeight: FontWeight.w800,
                    ),
                  ),
                  Text(
                    'in $nextCountdown',
                    style: TextStyle(
                      color: Colors.white.withValues(alpha: 0.88),
                      fontSize: 14,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 6),
              Text(
                '${location.displayLabel} · ${method.id.toUpperCase()} · Asr ${store.asrShadowFactor}x',
                style: TextStyle(
                  color: Colors.white.withValues(alpha: 0.82),
                  fontSize: 12,
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 14),
        // Daily Schedule Card
        Card(
          child: Padding(
            padding: const EdgeInsets.all(14),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    IconButton(
                      tooltip: l10n.t('previousDay'),
                      onPressed: () => setState(() {
                        _selectedDate = _selectedDate.subtract(
                          const Duration(days: 1),
                        );
                      }),
                      icon: const Icon(Icons.chevron_left),
                    ),
                    Expanded(
                      child: InkWell(
                        onTap: isToday
                            ? null
                            : () => setState(() => _selectedDate = _today()),
                        child: Column(
                          children: [
                            Text(
                              isToday
                                  ? '${l10n.t('today')} · ${_selectedDate.year}-${_selectedDate.month.toString().padLeft(2, '0')}-${_selectedDate.day.toString().padLeft(2, '0')}'
                                  : '${_selectedDate.year}-${_selectedDate.month.toString().padLeft(2, '0')}-${_selectedDate.day.toString().padLeft(2, '0')}',
                              textAlign: TextAlign.center,
                              style: TextStyle(
                                fontWeight: FontWeight.w700,
                                color: accent,
                              ),
                            ),
                            Text(
                              hijri.isRamadan
                                  ? '$hijriLabel · ${l10n.t('ramadanMonth')}'
                                  : hijriLabel,
                              key: const Key('hijri-date-label'),
                              textAlign: TextAlign.center,
                              style: TextStyle(
                                fontSize: 12,
                                fontWeight: hijri.isRamadan
                                    ? FontWeight.w700
                                    : FontWeight.w500,
                                color: hijri.isRamadan ? gold : muted,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ),
                    IconButton(
                      tooltip: l10n.t('nextDay'),
                      onPressed: () => setState(() {
                        _selectedDate = _selectedDate.add(
                          const Duration(days: 1),
                        );
                      }),
                      icon: const Icon(Icons.chevron_right),
                    ),
                  ],
                ),
                const Divider(height: 10),
                for (final entry in times.ordered)
                  Builder(
                    builder: (context) {
                      final isObligatory = prayerNames.contains(entry.$1);
                      final isLogged = isObligatory &&
                          store.isPrayerLogged(_selectedDate, entry.$1);
                      final isNext = isToday && entry.$1 == next.$1;
                      return Container(
                        key: Key('prayer-row-${entry.$1.toLowerCase()}'),
                        margin: const EdgeInsets.symmetric(vertical: 3),
                        padding: const EdgeInsets.symmetric(
                          horizontal: 10,
                          vertical: 8,
                        ),
                        decoration: BoxDecoration(
                          color: isNext
                              ? accent.withValues(alpha: 0.12)
                              : Colors.transparent,
                          borderRadius: BorderRadius.circular(10),
                          border: isNext
                              ? Border.all(color: gold, width: 1.2)
                              : null,
                        ),
                        child: Wrap(
                          alignment: WrapAlignment.spaceBetween,
                          crossAxisAlignment: WrapCrossAlignment.center,
                          spacing: 8,
                          runSpacing: 4,
                          children: [
                            Row(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                if (isObligatory)
                                  IconButton(
                                    key: Key(
                                      'log-prayer-${entry.$1.toLowerCase()}',
                                    ),
                                    padding: EdgeInsets.zero,
                                    constraints: const BoxConstraints(
                                      minWidth: 30,
                                      minHeight: 30,
                                    ),
                                    visualDensity: VisualDensity.compact,
                                    onPressed: store.saving
                                        ? null
                                        : () => store.togglePrayerLogged(
                                            _selectedDate,
                                            entry.$1,
                                          ),
                                    icon: Icon(
                                      isLogged
                                          ? Icons.check_circle
                                          : Icons.radio_button_unchecked,
                                      size: 20,
                                      color: isLogged ? accent : muted,
                                    ),
                                  )
                                else
                                  const SizedBox(width: 30),
                                const SizedBox(width: 6),
                                Flexible(
                                  child: Text(
                                    l10n.prayerName(entry.$1),
                                    style: TextStyle(
                                      fontWeight: isNext
                                          ? FontWeight.w700
                                          : FontWeight.w500,
                                      fontSize: 15,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                            Text(
                              formatPrayerClock(
                                entry.$2,
                                use24Hour: store.use24Hour,
                              ),
                              style: TextStyle(
                                fontWeight: FontWeight.w700,
                                fontSize: 15,
                                color: isNext ? accent : null,
                              ),
                            ),
                          ],
                        ),
                      );
                    },
                  ),
                const Divider(height: 14),
                Wrap(
                  alignment: WrapAlignment.spaceBetween,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  spacing: 8,
                  runSpacing: 4,
                  children: [
                    Text(
                      '${l10n.t('todayPrayers')}: $loggedCount / 5',
                      key: const Key('daily-prayer-log-summary'),
                      style: TextStyle(
                        fontSize: 13,
                        fontWeight: FontWeight.w700,
                        color: accent,
                      ),
                    ),
                    Wrap(
                      crossAxisAlignment: WrapCrossAlignment.center,
                      spacing: 6,
                      children: [
                        Text(
                          l10n.t('prayerReminders'),
                          style: TextStyle(fontSize: 12, color: muted),
                        ),
                        Switch(
                          key: const Key('prayer-reminders-switch'),
                          value: store.prayerRemindersEnabled,
                          onChanged: store.saving
                              ? null
                              : (enabled) => _toggleReminders(
                                  store,
                                  l10n,
                                  todayTimes,
                                  enabled,
                                ),
                        ),
                      ],
                    ),
                  ],
                ),
              ],
            ),
          ),
        ),
        const SizedBox(height: 14),
        // Working Qibla Compass Card
        Card(
          key: const Key('qibla-compass-card'),
          child: Padding(
            padding: const EdgeInsets.all(18),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Wrap(
                  alignment: WrapAlignment.spaceBetween,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  spacing: 8,
                  runSpacing: 6,
                  children: [
                    Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(Icons.explore, color: gold, size: 22),
                        const SizedBox(width: 8),
                        Flexible(
                          child: Text(
                            l10n.t('qiblaCompass'),
                            style: Theme.of(context).textTheme.titleMedium?.copyWith(
                              fontWeight: FontWeight.w700,
                              color: accent,
                            ),
                          ),
                        ),
                      ],
                    ),
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 10,
                        vertical: 4,
                      ),
                      decoration: BoxDecoration(
                        color: aligned
                            ? _emerald.withValues(alpha: 0.16)
                            : gold.withValues(alpha: 0.15),
                        borderRadius: BorderRadius.circular(999),
                        border: Border.all(color: aligned ? accent : gold),
                      ),
                      child: Text(
                        aligned
                            ? l10n.t('facingQibla')
                            : turnDeg > 0
                            ? '${l10n.t('turnRight')} ${turnDeg.round()}°'
                            : '${l10n.t('turnLeft')} ${turnDeg.abs().round()}°',
                        style: TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.w700,
                          color: aligned ? accent : gold,
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 16),
                Center(
                  child: SizedBox(
                    width: 220,
                    height: 220,
                    child: CustomPaint(
                      painter: _QiblaDialPainter(
                        headingDegrees: heading,
                        qiblaDegrees: qibla.bearingDegrees,
                        aligned: aligned,
                        isDark: isDark,
                      ),
                    ),
                  ),
                ),
                const SizedBox(height: 14),
                Text(
                  '${l10n.t('qiblaBearing')}: ${qibla.bearingDegrees.round()}° (${qibla.compassPoint}) · '
                  '${qibla.distanceKm.round()} km ${l10n.t('toMakkah')}',
                  textAlign: TextAlign.center,
                  style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 14),
                ),
                const SizedBox(height: 6),
                if (hasLiveCompass)
                  Text(
                    _liveSample!.accuracy < 2
                        ? 'Live heading: ${heading.round()}° · Move phone in a figure-8 to calibrate sensor.'
                        : 'Live compass active · Device heading: ${heading.round()}°',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 12, color: muted),
                  )
                else ...[
                  Text(
                    'No live magnetometer detected here — point phone N toward true north or rotate preview (${heading.round()}°):',
                    textAlign: TextAlign.center,
                    style: TextStyle(fontSize: 12, color: muted),
                  ),
                  Slider(
                    key: const Key('qibla-preview-slider'),
                    value: _previewHeading,
                    min: 0,
                    max: 359,
                    onChanged: (value) => setState(() => _previewHeading = value),
                  ),
                ],
              ],
            ),
          ),
        ),
      ],
    );
  }

  Future<void> _openSettings(BuildContext context, SijdaStore store) async {
    await showDialog<void>(
      context: context,
      builder: (dialogCtx) => _PrayerSettingsDialog(store: store),
    );
    if (mounted && store.prayerRemindersEnabled) {
      final now = _now();
      final loc = store.resolvedLocation;
      final times = calculatePrayerTimes(
        date: now,
        latitude: loc.latitude,
        longitude: loc.longitude,
        timeZoneHours: loc.timeZoneHours,
        method: CalculationMethod.fromId(store.calcMethod),
        asrShadowFactor: store.asrShadowFactor,
      );
      await _syncReminderAlarms(SijdaL10n(store.language), times);
    }
  }

  Future<void> _toggleReminders(
    SijdaStore store,
    SijdaL10n l10n,
    DailyPrayerTimes times,
    bool enabled,
  ) async {
    await store.setPrayerRemindersEnabled(enabled);
    if (enabled) {
      await _syncReminderAlarms(l10n, times);
    } else {
      await SystemBridge.cancelPrayerReminders();
    }
  }

  Future<void> _syncReminderAlarms(
    SijdaL10n l10n,
    DailyPrayerTimes times,
  ) async {
    final now = _now();
    var id = 201;
    final items = <Map<String, Object>>[];
    for (final (name, time) in times.ordered) {
      if (!prayerNames.contains(name)) continue;
      final target = time.isAfter(now) ? time : time.add(const Duration(days: 1));
      items.add({
        'id': id++,
        'title': '${l10n.t('appTitle')} · ${l10n.prayerName(name)}',
        'body': l10n.t('prayerReminders'),
        'triggerAtMs': target.millisecondsSinceEpoch,
      });
    }
    await SystemBridge.schedulePrayerReminders(items);
  }
}

class _QiblaDialPainter extends CustomPainter {
  const _QiblaDialPainter({
    required this.headingDegrees,
    required this.qiblaDegrees,
    required this.aligned,
    required this.isDark,
  });

  final double headingDegrees;
  final double qiblaDegrees;
  final bool aligned;
  final bool isDark;

  @override
  void paint(Canvas canvas, Size size) {
    final center = Offset(size.width / 2, size.height / 2);
    final radius = math.min(size.width, size.height) / 2 - 8;

    final dialFill = Paint()
      ..color = isDark ? const Color(0xFF11221B) : Colors.white
      ..style = PaintingStyle.fill;
    final dialBorder = Paint()
      ..color = aligned
          ? (isDark ? _emeraldBright : _emerald)
          : (isDark ? const Color(0xFF28483A) : const Color(0xFFDED8CD))
      ..strokeWidth = aligned ? 3.5 : 2.0
      ..style = PaintingStyle.stroke;

    canvas.drawCircle(center, radius, dialFill);
    canvas.drawCircle(center, radius, dialBorder);

    // Draw compass rose ticks rotated opposite to device heading.
    final roseRotation = -headingDegrees * math.pi / 180.0;
    canvas.save();
    canvas.translate(center.dx, center.dy);
    canvas.rotate(roseRotation);

    final tickPaint = Paint()
      ..color = isDark ? const Color(0xFF6B8A7C) : const Color(0xFF94A39B)
      ..strokeWidth = 1.5;

    for (var deg = 0; deg < 360; deg += 30) {
      final rad = deg * math.pi / 180.0;
      final inner = radius - (deg % 90 == 0 ? 14 : 8);
      canvas.drawLine(
        Offset(math.sin(rad) * inner, -math.cos(rad) * inner),
        Offset(math.sin(rad) * radius, -math.cos(rad) * radius),
        tickPaint,
      );
    }

    const cardinals = [('N', 0.0), ('E', 90.0), ('S', 180.0), ('W', 270.0)];
    for (final (label, deg) in cardinals) {
      final rad = deg * math.pi / 180.0;
      final pos = Offset(
        math.sin(rad) * (radius - 26),
        -math.cos(rad) * (radius - 26),
      );
      final tp = TextPainter(
        text: TextSpan(
          text: label,
          style: TextStyle(
            fontSize: 13,
            fontWeight: FontWeight.w800,
            color: label == 'N'
                ? const Color(0xFFD97706)
                : (isDark ? const Color(0xFFE8F3EE) : _emerald),
          ),
        ),
        textDirection: TextDirection.ltr,
      )..layout();
      canvas.save();
      canvas.translate(pos.dx, pos.dy);
      canvas.rotate(-roseRotation);
      tp.paint(canvas, Offset(-tp.width / 2, -tp.height / 2));
      canvas.restore();
    }

    // Qibla needle inside rotating compass rose at exact true-north Qibla bearing.
    final qiblaRad = qiblaDegrees * math.pi / 180.0;
    canvas.rotate(qiblaRad);

    final needlePaint = Paint()
      ..color = aligned ? (isDark ? _emeraldBright : _emerald) : _gold
      ..style = PaintingStyle.fill;
    final needlePath = Path()
      ..moveTo(0, -(radius - 38))
      ..lineTo(10, 6)
      ..lineTo(0, -2)
      ..lineTo(-10, 6)
      ..close();
    canvas.drawPath(needlePath, needlePaint);

    // Small gold Ka'bah square icon at needle tip
    canvas.drawRect(
      Rect.fromCenter(center: Offset(0, -(radius - 42)), width: 10, height: 10),
      Paint()..color = isDark ? const Color(0xFF0A1410) : const Color(0xFF1B2A24),
    );
    canvas.restore();

    // Center hub dot
    canvas.drawCircle(center, 5, Paint()..color = _gold);
  }

  @override
  bool shouldRepaint(covariant _QiblaDialPainter oldDelegate) =>
      oldDelegate.headingDegrees != headingDegrees ||
      oldDelegate.qiblaDegrees != qiblaDegrees ||
      oldDelegate.aligned != aligned ||
      oldDelegate.isDark != isDark;
}

class _PrayerSettingsDialog extends StatefulWidget {
  const _PrayerSettingsDialog({required this.store});

  final SijdaStore store;

  @override
  State<_PrayerSettingsDialog> createState() => _PrayerSettingsDialogState();
}

class _PrayerSettingsDialogState extends State<_PrayerSettingsDialog> {
  final _formKey = GlobalKey<FormState>();
  late bool _useCustom = widget.store.customLatitude != null;
  late String _cityId = widget.store.prayerCityId;
  late String _method = widget.store.calcMethod;
  late int _asrFactor = widget.store.asrShadowFactor;
  late bool _use24Hour = widget.store.use24Hour;
  late int _hijriOffset = widget.store.hijriOffsetDays;
  late final _latCtrl = TextEditingController(
    text: (widget.store.customLatitude ?? widget.store.resolvedLocation.latitude)
        .toStringAsFixed(4),
  );
  late final _lonCtrl = TextEditingController(
    text: (widget.store.customLongitude ?? widget.store.resolvedLocation.longitude)
        .toStringAsFixed(4),
  );
  late final _tzCtrl = TextEditingController(
    text: (widget.store.customTimezoneHours ??
            widget.store.resolvedLocation.timeZoneHours)
        .toString(),
  );
  late final _nameCtrl = TextEditingController(
    text: widget.store.customLocationName,
  );

  @override
  void dispose() {
    _latCtrl.dispose();
    _lonCtrl.dispose();
    _tzCtrl.dispose();
    _nameCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      key: const Key('prayer-settings-dialog'),
      title: const Text('Location & calculation settings'),
      content: SizedBox(
        width: double.maxFinite,
        child: Form(
          key: _formKey,
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('Custom coordinates (offline)'),
                  value: _useCustom,
                  onChanged: (v) => setState(() => _useCustom = v),
                ),
                if (!_useCustom)
                  DropdownButtonFormField<String>(
                    initialValue: bundledPrayerCities.any((c) => c.id == _cityId)
                        ? _cityId
                        : 'makkah',
                    isExpanded: true,
                    decoration: const InputDecoration(labelText: 'City'),
                    items: [
                      for (final city in bundledPrayerCities)
                        DropdownMenuItem(
                          value: city.id,
                          child: Text(city.displayLabel),
                        ),
                    ],
                    onChanged: (v) {
                      if (v != null) setState(() => _cityId = v);
                    },
                  )
                else ...[
                  TextFormField(
                    controller: _nameCtrl,
                    decoration: const InputDecoration(
                      labelText: 'Location label (optional)',
                    ),
                  ),
                  const SizedBox(height: 10),
                  Row(
                    children: [
                      Expanded(
                        child: TextFormField(
                          controller: _latCtrl,
                          keyboardType: const TextInputType.numberWithOptions(
                            signed: true,
                            decimal: true,
                          ),
                          decoration: const InputDecoration(labelText: 'Latitude'),
                          validator: (v) {
                            final n = double.tryParse(v?.trim() ?? '');
                            return (n == null || n < -90 || n > 90)
                                ? '-90..90'
                                : null;
                          },
                        ),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: TextFormField(
                          controller: _lonCtrl,
                          keyboardType: const TextInputType.numberWithOptions(
                            signed: true,
                            decimal: true,
                          ),
                          decoration: const InputDecoration(labelText: 'Longitude'),
                          validator: (v) {
                            final n = double.tryParse(v?.trim() ?? '');
                            return (n == null || n < -180 || n > 180)
                                ? '-180..180'
                                : null;
                          },
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  TextFormField(
                    controller: _tzCtrl,
                    keyboardType: const TextInputType.numberWithOptions(
                      signed: true,
                      decimal: true,
                    ),
                    decoration: const InputDecoration(
                      labelText: 'UTC offset (hours, e.g. 4 or -5)',
                    ),
                    validator: (v) {
                      final n = double.tryParse(v?.trim() ?? '');
                      return (n == null || n < -12 || n > 14)
                          ? '-12..14'
                          : null;
                    },
                  ),
                ],
                const SizedBox(height: 14),
                DropdownButtonFormField<String>(
                  initialValue: _method,
                  isExpanded: true,
                  decoration: const InputDecoration(
                    labelText: 'Calculation convention',
                  ),
                  items: [
                    for (final m in CalculationMethod.values)
                      DropdownMenuItem(value: m.id, child: Text(m.label)),
                  ],
                  onChanged: (v) {
                    if (v != null) setState(() => _method = v);
                  },
                ),
                const SizedBox(height: 14),
                DropdownButtonFormField<int>(
                  initialValue: _asrFactor,
                  isExpanded: true,
                  decoration: const InputDecoration(labelText: 'Asr method'),
                  items: const [
                    DropdownMenuItem(
                      value: 1,
                      child: Text('Standard (1x shadow)'),
                    ),
                    DropdownMenuItem(
                      value: 2,
                      child: Text('Hanafi (2x shadow)'),
                    ),
                  ],
                  onChanged: (v) {
                    if (v != null) setState(() => _asrFactor = v);
                  },
                ),
                const SizedBox(height: 10),
                DropdownButtonFormField<int>(
                  initialValue: _hijriOffset,
                  isExpanded: true,
                  decoration: const InputDecoration(
                    labelText: 'Hijri moon-sighting adjustment',
                  ),
                  items: const [
                    DropdownMenuItem(value: -2, child: Text('-2 days')),
                    DropdownMenuItem(value: -1, child: Text('-1 day')),
                    DropdownMenuItem(value: 0, child: Text('0 days (Standard)')),
                    DropdownMenuItem(value: 1, child: Text('+1 day')),
                    DropdownMenuItem(value: 2, child: Text('+2 days')),
                  ],
                  onChanged: (v) {
                    if (v != null) setState(() => _hijriOffset = v);
                  },
                ),
                const SizedBox(height: 10),
                SwitchListTile(
                  contentPadding: EdgeInsets.zero,
                  title: const Text('24-hour clock'),
                  value: _use24Hour,
                  onChanged: (v) => setState(() => _use24Hour = v),
                ),
              ],
            ),
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: Text(SijdaL10n(widget.store.language).t('cancel')),
        ),
        FilledButton(
          onPressed: () async {
            if (!_formKey.currentState!.validate()) return;
            await widget.store.setPrayerSettings(
              cityId: _cityId,
              lat: _useCustom ? double.parse(_latCtrl.text.trim()) : null,
              lon: _useCustom ? double.parse(_lonCtrl.text.trim()) : null,
              tzHours: _useCustom ? double.parse(_tzCtrl.text.trim()) : null,
              customName: _nameCtrl.text.trim(),
              method: _method,
              shadowFactor: _asrFactor,
              is24Hour: _use24Hour,
            );
            if (_hijriOffset != widget.store.hijriOffsetDays) {
              await widget.store.setHijriOffsetDays(_hijriOffset);
            }
            if (context.mounted) Navigator.pop(context);
          },
          child: Text(SijdaL10n(widget.store.language).t('save')),
        ),
      ],
    );
  }
}
