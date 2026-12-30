import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'l10n.dart';
import 'prayer_math.dart';

const prayerNames = ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'];

enum TasbeehMode { guided, free }

enum FreeBeepMode { off, once, every }

abstract interface class StateStorage {
  Future<String?> read();
  Future<void> write(String value);
}

class PreferencesStorage implements StateStorage {
  final SharedPreferencesAsync _preferences = SharedPreferencesAsync();
  static const _key = 'sijda.state.v1';

  @override
  Future<String?> read() => _preferences.getString(_key);

  @override
  Future<void> write(String value) => _preferences.setString(_key, value);
}

class SijdaStore extends ChangeNotifier {
  SijdaStore(this._storage);

  final StateStorage _storage;
  final Map<String, int> _balances = {
    for (final prayer in prayerNames) prayer: 0,
    'Fasts': 0,
  };
  Map<String, int> get balances => Map.unmodifiable(_balances);
  int tasbeeh = 0;
  int guidedCount = 0;
  TasbeehMode mode = TasbeehMode.guided;
  bool guidedBeep = true;
  bool vibrationBeep = true;
  bool darkTheme = false;
  String language = 'en';
  String prayerCityId = 'makkah';
  double? customLatitude;
  double? customLongitude;
  double? customTimezoneHours;
  String customLocationName = '';
  String calcMethod = 'mwl';
  int asrShadowFactor = 1;
  bool use24Hour = false;
  int hijriOffsetDays = 0;
  bool prayerRemindersEnabled = false;
  Map<String, List<String>> prayerLog = {};

  static Map<String, List<String>> _decodePrayerLog(Object? raw) {
    if (raw is! Map) return {};
    final parsed = <String, List<String>>{};
    final sortedKeys = raw.keys.whereType<String>().toList()..sort();
    // Retain at most 60 most recent calendar days cleanly to keep prefs small.
    final recentKeys = sortedKeys.length > 60
        ? sortedKeys.sublist(sortedKeys.length - 60)
        : sortedKeys;
    for (final dayKey in recentKeys) {
      final list = raw[dayKey];
      if (list is List) {
        final clean = list
            .whereType<String>()
            .where((p) => prayerNames.contains(p))
            .toSet()
            .toList()
          ..sort();
        if (clean.isNotEmpty) parsed[dayKey] = clean;
      }
    }
    return parsed;
  }
  FreeBeepMode freeBeepMode = FreeBeepMode.off;
  int freeBeepInterval = 100;
  int get activeCount => mode == TasbeehMode.guided ? guidedCount : tasbeeh;
  bool get guidedComplete => guidedCount == 100;
  int get stageIndex => guidedCount < 34 ? 0 : (guidedCount < 67 ? 1 : 2);
  int get stageTarget => stageIndex == 0 ? 34 : 33;
  int get stageCount => guidedCount - [0, 34, 67][stageIndex];
  String get dhikr =>
      ['Allahu Akbar', 'Alhamdulillah', 'SubhanAllah'][stageIndex];
  String get arabicDhikr =>
      ['الله أكبر', 'الحمد لله', 'سبحان الله'][stageIndex];
  bool saving = false;
  String? error;

  static Future<SijdaStore> load({StateStorage? storage}) async {
    final store = SijdaStore(storage ?? PreferencesStorage());
    final raw = await store._storage.read();
    if (raw == null) return store;
    final decoded = jsonDecode(raw);
    if (decoded is! Map<String, dynamic> ||
        ![1, 2, 3].contains(decoded['version'])) {
      throw const FormatException('Unsupported saved data format.');
    }
    int number(Object? value) {
      if (value is! int || value < 0 || value > 1000000) {
        throw const FormatException('Invalid saved count.');
      }
      return value;
    }

    store.tasbeeh = number(decoded['tasbeeh']);
    if (decoded['version'] == 1) {
      if (![33, 34, 100].contains(number(decoded['target']))) {
        throw const FormatException('Invalid saved tasbeeh target.');
      }
      // Old target-based counts are free counts, not guided-sequence progress.
      store.mode = TasbeehMode.free;
    } else {
      store.guidedCount = number(decoded['guidedCount']);
      if (store.guidedCount > 100 ||
          !TasbeehMode.values.any((mode) => mode.name == decoded['mode'])) {
        throw const FormatException('Invalid saved guided session.');
      }
      store.mode = TasbeehMode.values.byName(decoded['mode'] as String);
    }
    if (decoded['version'] == 3) {
      if (decoded['guidedBeep'] is! bool ||
          (decoded.containsKey('vibrationBeep') &&
              decoded['vibrationBeep'] is! bool) ||
          (decoded.containsKey('darkTheme') &&
              decoded['darkTheme'] is! bool) ||
          (decoded.containsKey('language') &&
              (decoded['language'] is! String ||
                  !supportedLanguages.contains(decoded['language']))) ||
          !FreeBeepMode.values.any(
            (mode) => mode.name == decoded['freeBeepMode'],
          )) {
        throw const FormatException('Invalid saved beep settings.');
      }
      store.guidedBeep = decoded['guidedBeep'] as bool;
      store.vibrationBeep = (decoded['vibrationBeep'] as bool?) ?? true;
      store.darkTheme = (decoded['darkTheme'] as bool?) ?? false;
      store.language = (decoded['language'] as String?) ?? 'en';
      store.prayerCityId = (decoded['prayerCityId'] as String?) ?? 'makkah';
      store.calcMethod = (decoded['calcMethod'] as String?) ?? 'mwl';
      store.asrShadowFactor =
          decoded['asrShadowFactor'] == 2 ? 2 : 1;
      store.use24Hour = (decoded['use24Hour'] as bool?) ?? false;
      final rawOffset = decoded['hijriOffsetDays'];
      store.hijriOffsetDays =
          rawOffset is int && rawOffset >= -2 && rawOffset <= 2 ? rawOffset : 0;
      store.prayerRemindersEnabled =
          (decoded['prayerRemindersEnabled'] as bool?) ?? false;
      store.prayerLog = _decodePrayerLog(decoded['prayerLog']);
      final rawLat = decoded['customLatitude'];
      final rawLon = decoded['customLongitude'];
      final rawTz = decoded['customTimezoneHours'];
      if (rawLat is num && rawLon is num && rawTz is num &&
          rawLat >= -90 && rawLat <= 90 &&
          rawLon >= -180 && rawLon <= 180 &&
          rawTz >= -12 && rawTz <= 14) {
        store.customLatitude = rawLat.toDouble();
        store.customLongitude = rawLon.toDouble();
        store.customTimezoneHours = rawTz.toDouble();
        store.customLocationName =
            (decoded['customLocationName'] as String?) ?? '';
      }
      store.freeBeepMode = FreeBeepMode.values.byName(
        decoded['freeBeepMode'] as String,
      );
      store.freeBeepInterval = number(decoded['freeBeepInterval']);
      if (store.freeBeepInterval == 0) {
        throw const FormatException('Beep interval must be positive.');
      }
    }
    final balances = decoded['balances'];
    if (balances is! Map<String, dynamic>) {
      throw const FormatException('Invalid saved balances.');
    }
    for (final key in store._balances.keys) {
      store._balances[key] = number(balances[key]);
    }
    return store;
  }

  String exportJson() {
    return const JsonEncoder.withIndent('  ').convert({
      'app': 'Sajdah',
      'version': 3,
      'exportedAt': DateTime.now().toUtc().toIso8601String(),
      'tasbeeh': tasbeeh,
      'guidedCount': guidedCount,
      'mode': mode.name,
      'guidedBeep': guidedBeep,
      'vibrationBeep': vibrationBeep,
      'darkTheme': darkTheme,
      'language': language,
      'prayerCityId': prayerCityId,
      'customLatitude': customLatitude,
      'customLongitude': customLongitude,
      'customTimezoneHours': customTimezoneHours,
      'customLocationName': customLocationName,
      'calcMethod': calcMethod,
      'asrShadowFactor': asrShadowFactor,
      'use24Hour': use24Hour,
      'hijriOffsetDays': hijriOffsetDays,
      'prayerRemindersEnabled': prayerRemindersEnabled,
      'prayerLog': prayerLog,
      'freeBeepMode': freeBeepMode.name,
      'freeBeepInterval': freeBeepInterval,
      'balances': _balances,
    });
  }

  Future<bool> importJson(String raw) async {
    final decoded = jsonDecode(raw);
    if (decoded is! Map<String, dynamic>) {
      throw const FormatException(
        'Invalid backup format: expected JSON object.',
      );
    }
    final version = decoded['version'];
    if (decoded['app'] != 'Sajdah' ||
        version is! int ||
        ![1, 2, 3].contains(version)) {
      throw const FormatException('Unsupported backup format or version.');
    }
    int number(Object? value, String name) {
      if (value is! int || value < 0 || value > 1000000) {
        throw FormatException('Invalid $name in backup.');
      }
      return value;
    }

    final newTasbeeh = number(decoded['tasbeeh'], 'tasbeeh count');
    var newGuided = 0;
    var newMode = TasbeehMode.free;
    if (version == 1) {
      if (![
        33,
        34,
        100,
      ].contains(number(decoded['target'], 'tasbeeh target'))) {
        throw const FormatException('Invalid tasbeeh target in backup.');
      }
    } else {
      newGuided = number(decoded['guidedCount'], 'guided count');
      if (newGuided > 100) {
        throw const FormatException('Guided count cannot exceed 100.');
      }
      final rawMode = decoded['mode'];
      if (rawMode is! String ||
          !TasbeehMode.values.any((mode) => mode.name == rawMode)) {
        throw const FormatException('Invalid tasbeeh mode in backup.');
      }
      newMode = TasbeehMode.values.byName(rawMode);
    }

    var newGuidedBeep = true;
    var newVibrationBeep = true;
    var newDarkTheme = false;
    var newLanguage = 'en';
    var newFreeBeepMode = FreeBeepMode.off;
    var newInterval = 100;
    if (version == 3) {
      if (decoded['guidedBeep'] is! bool) {
        throw const FormatException('Invalid guided beep setting in backup.');
      }
      if (decoded.containsKey('vibrationBeep') &&
          decoded['vibrationBeep'] is! bool) {
        throw const FormatException('Invalid vibration beep setting in backup.');
      }
      if (decoded.containsKey('darkTheme') &&
          decoded['darkTheme'] is! bool) {
        throw const FormatException('Invalid theme setting in backup.');
      }
      if (decoded.containsKey('language') &&
          (decoded['language'] is! String ||
              !supportedLanguages.contains(decoded['language']))) {
        throw const FormatException('Invalid language setting in backup.');
      }
      newGuidedBeep = decoded['guidedBeep'] as bool;
      newVibrationBeep = (decoded['vibrationBeep'] as bool?) ?? true;
      newDarkTheme = (decoded['darkTheme'] as bool?) ?? false;
      newLanguage = (decoded['language'] as String?) ?? 'en';
      final rawFreeBeepMode = decoded['freeBeepMode'];
      if (rawFreeBeepMode is! String ||
          !FreeBeepMode.values.any((mode) => mode.name == rawFreeBeepMode)) {
        throw const FormatException('Invalid free beep setting in backup.');
      }
      newFreeBeepMode = FreeBeepMode.values.byName(rawFreeBeepMode);
      newInterval = number(decoded['freeBeepInterval'], 'beep interval');
      if (newInterval < 1) {
        throw const FormatException('Beep interval must be positive.');
      }
      final newCityId = (decoded['prayerCityId'] as String?) ?? 'makkah';
      final newCalcMethod = (decoded['calcMethod'] as String?) ?? 'mwl';
      final newAsrFactor = decoded['asrShadowFactor'] == 2 ? 2 : 1;
      final newUse24Hour = (decoded['use24Hour'] as bool?) ?? false;
      final rawOffset = decoded['hijriOffsetDays'];
      final newHijriOffset =
          rawOffset is int && rawOffset >= -2 && rawOffset <= 2 ? rawOffset : 0;
      final newReminders =
          (decoded['prayerRemindersEnabled'] as bool?) ?? false;
      final newPrayerLog = _decodePrayerLog(decoded['prayerLog']);
      final rawLat = decoded['customLatitude'];
      final rawLon = decoded['customLongitude'];
      final rawTz = decoded['customTimezoneHours'];
      final hasCustom = rawLat is num &&
          rawLon is num &&
          rawTz is num &&
          rawLat >= -90 &&
          rawLat <= 90 &&
          rawLon >= -180 &&
          rawLon <= 180 &&
          rawTz >= -12 &&
          rawTz <= 14;
      final newCustomLat = hasCustom ? rawLat.toDouble() : null;
      final newCustomLon = hasCustom ? rawLon.toDouble() : null;
      final newCustomTz = hasCustom ? rawTz.toDouble() : null;
      final newCustomName =
          hasCustom ? ((decoded['customLocationName'] as String?) ?? '') : '';

      final balances = decoded['balances'];
      if (balances is! Map<String, dynamic>) {
        throw const FormatException('Invalid balances map in backup.');
      }
      final newBalances = <String, int>{};
      for (final key in _balances.keys) {
        newBalances[key] = number(balances[key], 'balance for $key');
      }

      return _save(
        count: newTasbeeh,
        newGuidedCount: newGuided,
        newMode: newMode,
        newGuidedBeep: newGuidedBeep,
        newVibrationBeep: newVibrationBeep,
        newDarkTheme: newDarkTheme,
        newLanguage: newLanguage,
        newPrayerCityId: newCityId,
        clearCustomLocation: !hasCustom,
        newCustomLat: newCustomLat,
        newCustomLon: newCustomLon,
        newCustomTz: newCustomTz,
        newCustomLocationName: newCustomName,
        newCalcMethod: newCalcMethod,
        newAsrFactor: newAsrFactor,
        newUse24Hour: newUse24Hour,
        newHijriOffset: newHijriOffset,
        newPrayerReminders: newReminders,
        newPrayerLog: newPrayerLog,
        newFreeBeepMode: newFreeBeepMode,
        newInterval: newInterval,
        balances: newBalances,
      );
    }
    final balances = decoded['balances'];
    if (balances is! Map<String, dynamic>) {
      throw const FormatException('Invalid balances map in backup.');
    }
    final newBalances = <String, int>{};
    for (final key in _balances.keys) {
      newBalances[key] = number(balances[key], 'balance for $key');
    }

    return _save(
      count: newTasbeeh,
      newGuidedCount: newGuided,
      newMode: newMode,
      newGuidedBeep: newGuidedBeep,
      newVibrationBeep: newVibrationBeep,
      newDarkTheme: newDarkTheme,
      newLanguage: newLanguage,
      newFreeBeepMode: newFreeBeepMode,
      newInterval: newInterval,
      balances: newBalances,
    );
  }

  int get prayersRemaining =>
      prayerNames.fold(0, (total, name) => total + _balances[name]!);

  bool isAlertMilestone(int countValue) {
    return mode == TasbeehMode.guided
        ? [34, 67, 100].contains(countValue)
        : switch (freeBeepMode) {
            FreeBeepMode.off => false,
            FreeBeepMode.once => countValue == freeBeepInterval,
            FreeBeepMode.every => countValue % freeBeepInterval == 0,
          };
  }

  Future<bool> incrementTasbeeh() async {
    if (saving || (mode == TasbeehMode.guided && guidedComplete)) return false;
    final next = activeCount + 1;
    final milestone = isAlertMilestone(next);
    final shouldBeep = mode == TasbeehMode.guided ? guidedBeep && milestone : milestone;
    final saved = await _saveActive(next);
    return saved && shouldBeep;
  }

  Future<void> undoTasbeeh() =>
      _saveActive(activeCount > 0 ? activeCount - 1 : 0);
  Future<void> resetTasbeeh() => _saveActive(0);
  Future<void> setMode(TasbeehMode value) => _save(newMode: value);

  Future<bool> _saveActive(int value) {
    if (mode == TasbeehMode.guided) {
      return _save(newGuidedCount: value);
    }
    return _save(count: value);
  }

  Future<void> setBeepSettings({
    required bool guided,
    required FreeBeepMode freeMode,
    required int interval,
    bool? vibration,
  }) {
    if (interval < 1 || interval > 1000000) {
      throw ArgumentError('Beep interval must be between 1 and 1,000,000.');
    }
    return _save(
      newGuidedBeep: guided,
      newVibrationBeep: vibration,
      newFreeBeepMode: freeMode,
      newInterval: interval,
    );
  }

  Future<void> setDarkTheme(bool value) => _save(newDarkTheme: value);

  Future<void> setLanguage(String value) {
    if (!supportedLanguages.contains(value)) {
      throw ArgumentError('Unsupported language: $value');
    }
    return _save(newLanguage: value);
  }

  PrayerCity get resolvedLocation {
    if (customLatitude != null &&
        customLongitude != null &&
        customTimezoneHours != null) {
      return PrayerCity(
        id: 'custom',
        name: customLocationName.trim().isEmpty
            ? 'Custom location'
            : customLocationName.trim(),
        country:
            '${customLatitude!.toStringAsFixed(2)}°, ${customLongitude!.toStringAsFixed(2)}°',
        latitude: customLatitude!,
        longitude: customLongitude!,
        timeZoneHours: customTimezoneHours!,
      );
    }
    return findPrayerCity(prayerCityId);
  }

  Future<void> setPrayerSettings({
    required String cityId,
    double? lat,
    double? lon,
    double? tzHours,
    String customName = '',
    required String method,
    required int shadowFactor,
    required bool is24Hour,
  }) {
    if (lat != null && (lat < -90 || lat > 90)) {
      throw ArgumentError('Latitude must be between -90 and 90.');
    }
    if (lon != null && (lon < -180 || lon > 180)) {
      throw ArgumentError('Longitude must be between -180 and 180.');
    }
    if (tzHours != null && (tzHours < -12 || tzHours > 14)) {
      throw ArgumentError('UTC offset must be between -12 and 14.');
    }
    final useCustom = lat != null && lon != null && tzHours != null;
    return _save(
      newPrayerCityId: cityId,
      clearCustomLocation: !useCustom,
      newCustomLat: useCustom ? lat : null,
      newCustomLon: useCustom ? lon : null,
      newCustomTz: useCustom ? tzHours : null,
      newCustomLocationName: useCustom ? customName : '',
      newCalcMethod: CalculationMethod.fromId(method).id,
      newAsrFactor: shadowFactor == 2 ? 2 : 1,
      newUse24Hour: is24Hour,
    );
  }

  Future<void> setHijriOffsetDays(int offset) {
    if (offset < -2 || offset > 2) {
      throw ArgumentError('Hijri offset must be between -2 and 2 days.');
    }
    return _save(newHijriOffset: offset);
  }

  Future<void> setPrayerRemindersEnabled(bool enabled) =>
      _save(newPrayerReminders: enabled);

  bool isPrayerLogged(DateTime date, String prayerId) =>
      prayerLog[formatDateKey(date)]?.contains(prayerId) ?? false;

  int loggedCountForDate(DateTime date) =>
      prayerLog[formatDateKey(date)]?.length ?? 0;

  Future<void> togglePrayerLogged(DateTime date, String prayerId) {
    if (!prayerNames.contains(prayerId)) {
      throw ArgumentError('Unsupported prayer for log: $prayerId');
    }
    final key = formatDateKey(date);
    final updated = Map<String, List<String>>.fromEntries(
      prayerLog.entries.map((e) => MapEntry(e.key, List<String>.from(e.value))),
    );
    final items = updated[key] ?? <String>[];
    if (items.contains(prayerId)) {
      items.remove(prayerId);
      if (items.isEmpty) {
        updated.remove(key);
      } else {
        updated[key] = items;
      }
    } else {
      updated[key] = [...items, prayerId];
    }
    return _save(newPrayerLog: _decodePrayerLog(updated));
  }

  Future<void> setBalance(String name, int value) {
    if (!_balances.containsKey(name) || value < 0 || value > 1000000) {
      throw ArgumentError('Balance must be between 0 and 1,000,000.');
    }
    return _save(balances: {..._balances, name: value});
  }

  Future<bool> _save({
    int? count,
    int? newGuidedCount,
    TasbeehMode? newMode,
    bool? newGuidedBeep,
    bool? newVibrationBeep,
    bool? newDarkTheme,
    String? newLanguage,
    String? newPrayerCityId,
    bool clearCustomLocation = false,
    double? newCustomLat,
    double? newCustomLon,
    double? newCustomTz,
    String? newCustomLocationName,
    String? newCalcMethod,
    int? newAsrFactor,
    bool? newUse24Hour,
    int? newHijriOffset,
    bool? newPrayerReminders,
    Map<String, List<String>>? newPrayerLog,
    FreeBeepMode? newFreeBeepMode,
    int? newInterval,
    Map<String, int>? balances,
  }) async {
    if (saving) throw StateError('A save is already in progress.');
    final nextCount = count ?? tasbeeh;
    if (nextCount > 1000000) {
      error = 'Counter limit reached. Reset the counter to continue.';
      notifyListeners();
      return false;
    }
    saving = true;
    error = null;
    notifyListeners();
    final nextCustomLat = clearCustomLocation ? null : (newCustomLat ?? customLatitude);
    final nextCustomLon = clearCustomLocation ? null : (newCustomLon ?? customLongitude);
    final nextCustomTz = clearCustomLocation ? null : (newCustomTz ?? customTimezoneHours);
    final nextCustomName = clearCustomLocation
        ? ''
        : (newCustomLocationName ?? customLocationName);
    try {
      await _storage.write(
        jsonEncode({
          'version': 3,
          'tasbeeh': nextCount,
          'guidedCount': newGuidedCount ?? guidedCount,
          'mode': (newMode ?? mode).name,
          'guidedBeep': newGuidedBeep ?? guidedBeep,
          'vibrationBeep': newVibrationBeep ?? vibrationBeep,
          'darkTheme': newDarkTheme ?? darkTheme,
          'language': newLanguage ?? language,
          'prayerCityId': newPrayerCityId ?? prayerCityId,
          'customLatitude': nextCustomLat,
          'customLongitude': nextCustomLon,
          'customTimezoneHours': nextCustomTz,
          'customLocationName': nextCustomName,
          'calcMethod': newCalcMethod ?? calcMethod,
          'asrShadowFactor': newAsrFactor ?? asrShadowFactor,
          'use24Hour': newUse24Hour ?? use24Hour,
          'hijriOffsetDays': newHijriOffset ?? hijriOffsetDays,
          'prayerRemindersEnabled': newPrayerReminders ?? prayerRemindersEnabled,
          'prayerLog': newPrayerLog ?? prayerLog,
          'freeBeepMode': (newFreeBeepMode ?? freeBeepMode).name,
          'freeBeepInterval': newInterval ?? freeBeepInterval,
          'balances': balances ?? _balances,
        }),
      );
      tasbeeh = nextCount;
      guidedCount = newGuidedCount ?? guidedCount;
      mode = newMode ?? mode;
      guidedBeep = newGuidedBeep ?? guidedBeep;
      vibrationBeep = newVibrationBeep ?? vibrationBeep;
      darkTheme = newDarkTheme ?? darkTheme;
      language = newLanguage ?? language;
      prayerCityId = newPrayerCityId ?? prayerCityId;
      customLatitude = nextCustomLat;
      customLongitude = nextCustomLon;
      customTimezoneHours = nextCustomTz;
      customLocationName = nextCustomName;
      calcMethod = newCalcMethod ?? calcMethod;
      asrShadowFactor = newAsrFactor ?? asrShadowFactor;
      use24Hour = newUse24Hour ?? use24Hour;
      hijriOffsetDays = newHijriOffset ?? hijriOffsetDays;
      prayerRemindersEnabled = newPrayerReminders ?? prayerRemindersEnabled;
      if (newPrayerLog != null) {
        prayerLog = newPrayerLog;
      }
      freeBeepMode = newFreeBeepMode ?? freeBeepMode;
      freeBeepInterval = newInterval ?? freeBeepInterval;
      if (balances != null) {
        _balances
          ..clear()
          ..addAll(balances);
      }
      return true;
    } on Exception catch (exception) {
      error = 'Could not save your change. Please try again. ($exception)';
      debugPrint('Sijda persistence failed: $exception');
      return false;
    } finally {
      saving = false;
      notifyListeners();
    }
  }
}
