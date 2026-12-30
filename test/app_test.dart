import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:sijda/main.dart';
import 'package:sijda/src/compass_service.dart';
import 'package:sijda/src/store.dart';

import 'store_test.dart' show MemoryStorage;

void main() {
  testWidgets(
    'automatic counter opens a bounded route separate from manual scrolling',
    (tester) async {
      tester.view.physicalSize = const Size(360, 640);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await tester.pumpWidget(SijdaApp(store: SijdaStore(MemoryStorage())));
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(NavigationDestination, 'Rakat'));
      await tester.pumpAndSettle();
      final open = find.byKey(const Key('open-automatic-rakat'));
      await tester.ensureVisible(open);
      await tester.tap(open);
      await tester.pumpAndSettle();
      expect(find.text('Automatic rakat'), findsOneWidget);
      expect(find.text('Manual counter'), findsNothing);
      expect(find.byType(SingleChildScrollView), findsNothing);
      expect(tester.takeException(), isNull);
      await tester.pageBack();
      await tester.pumpAndSettle();
      expect(find.text('Manual counter'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('about dialog exposes privacy policy and deletion contact', (
    tester,
  ) async {
    PackageInfo.setMockInitialValues(
      appName: 'Sajdah',
      packageName: 'app.sijda.sijda',
      version: '0.1.18',
      buildNumber: '19',
      buildSignature: '',
    );
    await tester.pumpWidget(SijdaApp(store: SijdaStore(MemoryStorage())));
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('About and privacy'));
    await tester.pumpAndSettle();
    expect(find.text('Read full privacy policy'), findsOneWidget);
    expect(find.text('0.1.18 (19)'), findsOneWidget);
    expect(
      find.text('Privacy and deletion: fehmatics@gmail.com'),
      findsOneWidget,
    );
  });

  Future<void> openTab(WidgetTester tester, String label) async {
    await tester.tap(
      find.descendant(
        of: find.byType(NavigationBar),
        matching: find.text(label),
      ),
    );
    await tester.pumpAndSettle();
  }

  testWidgets(
    'beep settings validate, save and trigger free interval playback',
    (tester) async {
      final store = SijdaStore(MemoryStorage());
      var beeps = 0;
      await tester.pumpWidget(
        SijdaApp(
          store: store,
          playBeep: () async {
            beeps++;
          },
        ),
      );
      await tester.pumpAndSettle();
      await openTab(tester, 'Tasbeeh');
      await tester.tap(find.text('Free count'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Beep: off'));
      await tester.pumpAndSettle();
      await tester.tap(find.byType(DropdownButtonFormField<FreeBeepMode>));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Every interval').last);
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextFormField), '0');
      await tester.ensureVisible(find.text('Save settings'));
      await tester.tap(find.text('Save settings'));
      await tester.pumpAndSettle();
      expect(find.textContaining('Enter a whole number'), findsOneWidget);
      await tester.enterText(find.byType(TextFormField), '2');
      await tester.tap(find.text('Save settings'));
      await tester.pumpAndSettle();
      expect(find.text('Beep every 2'), findsOneWidget);
      final area = find.byKey(const Key('tasbeeh-count-area'));
      await tester.tap(area);
      await tester.pumpAndSettle();
      expect(beeps, 0);
      await tester.tap(area);
      await tester.pumpAndSettle();
      expect(beeps, 1);
      expect(store.tasbeeh, 2);
    },
  );

  testWidgets('audio failures report saved count without rolling back', (
    tester,
  ) async {
    final store = SijdaStore(MemoryStorage())..guidedCount = 33;
    await tester.pumpWidget(
      SijdaApp(
        store: store,
        playBeep: () async {
          throw Exception('Audio unavailable');
        },
      ),
    );
    await tester.pumpAndSettle();
    await openTab(tester, 'Tasbeeh');
    await tester.tap(find.byKey(const Key('tasbeeh-count-area')));
    await tester.pumpAndSettle();
    expect(store.guidedCount, 34);
    expect(
      find.textContaining('Count saved, but the beep could not play'),
      findsOneWidget,
    );
  });

  testWidgets('tasbeeh count, undo and cancelled reset', (tester) async {
    final store = SijdaStore(MemoryStorage());
    await tester.pumpWidget(SijdaApp(store: store));
    await tester.pumpAndSettle();
    await openTab(tester, 'Tasbeeh');
    await tester.tap(find.byKey(const Key('tasbeeh-count-area')));
    await tester.pumpAndSettle();
    expect(store.guidedCount, 1);
    await tester.ensureVisible(find.text('Reset'));
    await tester.tap(find.text('Reset'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Cancel'));
    await tester.pumpAndSettle();
    expect(store.guidedCount, 1);
    await tester.ensureVisible(find.text('Minus 1'));
    await tester.tap(find.text('Minus 1'));
    await tester.pumpAndSettle();
    expect(store.guidedCount, 0);
    expect(tester.takeException(), isNull);
  });

  testWidgets(
    'background taps count, controls do not, and modes stay separate',
    (tester) async {
      final store = SijdaStore(MemoryStorage())..guidedCount = 99;
      var beeps = 0;
      await tester.pumpWidget(
        SijdaApp(
          store: store,
          playBeep: () async {
            beeps++;
          },
        ),
      );
      await tester.pumpAndSettle();
      await openTab(tester, 'Tasbeeh');
      final area = find.byKey(const Key('tasbeeh-count-area'));
      await tester.tapAt(tester.getTopLeft(area) + const Offset(8, 8));
      await tester.pumpAndSettle();
      expect(store.guidedCount, 100);
      expect(beeps, 1);
      expect(find.text('Sequence complete'), findsOneWidget);
      await tester.tap(area);
      await tester.pumpAndSettle();
      expect(store.guidedCount, 100);
      await tester.ensureVisible(find.text('Free count'));
      await tester.tap(find.text('Free count'));
      await tester.pumpAndSettle();
      expect(store.tasbeeh, 0);
      await tester.tap(area);
      await tester.pumpAndSettle();
      expect(store.tasbeeh, 1);
      await tester.ensureVisible(find.text('Reset'));
      await tester.tap(find.text('Reset'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Confirm'));
      await tester.pumpAndSettle();
      expect(store.tasbeeh, 0);
      expect(store.guidedCount, 100);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets('manual rakat survives tab switching and supports reset', (
    tester,
  ) async {
    await tester.pumpWidget(SijdaApp(store: SijdaStore(MemoryStorage())));
    await tester.pumpAndSettle();
    await openTab(tester, 'Rakat');
    await tester.ensureVisible(find.text('Record one rakat'));
    await tester.tap(find.text('Record one rakat'));
    await tester.pumpAndSettle();
    expect(find.text('1 / 2'), findsOneWidget);
    await openTab(tester, 'Home');
    await openTab(tester, 'Rakat');
    await tester.ensureVisible(find.text('Record one rakat'));
    expect(find.text('1 / 2'), findsOneWidget);
    await tester.tap(find.text('Record one rakat'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Session target reached'), findsOneWidget);
    await tester.ensureVisible(find.text('New session'));
    await tester.tap(find.text('New session'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('Confirm'));
    await tester.pumpAndSettle();
    expect(find.text('0 / 2'), findsOneWidget);
  });

  testWidgets('qaza validates, saves and confirms a deduction', (tester) async {
    final store = SijdaStore(MemoryStorage());
    await tester.pumpWidget(SijdaApp(store: store));
    await tester.pumpAndSettle();
    await openTab(tester, 'Qaza');
    await tester.tap(find.text('Set Fajr balance'));
    await tester.pumpAndSettle();
    await tester.enterText(find.byType(TextFormField), '-2');
    await tester.tap(find.text('Save balance'));
    await tester.pumpAndSettle();
    expect(find.textContaining('Enter a whole number'), findsOneWidget);
    await tester.enterText(find.byType(TextFormField), '5');
    await tester.tap(find.text('Save balance'));
    await tester.pumpAndSettle();
    expect(store.balances['Fajr'], 5);
    await tester.tap(find.text('Made up one').first);
    await tester.pumpAndSettle();
    await tester.tap(find.text('Confirm'));
    await tester.pumpAndSettle();
    expect(store.balances['Fajr'], 4);
    expect(store.balances['Fasts'], 0);
    expect(tester.takeException(), isNull);
  });

  testWidgets('save failures are visible without advancing the count', (
    tester,
  ) async {
    final storage = MemoryStorage()..fail = true;
    final store = SijdaStore(storage);
    await tester.pumpWidget(SijdaApp(store: store));
    await tester.pumpAndSettle();
    await openTab(tester, 'Tasbeeh');
    await tester.tap(find.byKey(const Key('tasbeeh-count-area')));
    await tester.pumpAndSettle();
    expect(find.textContaining('Could not save your change'), findsOneWidget);
    expect(store.guidedCount, 0);
    storage.fail = false;
    await tester.ensureVisible(find.byKey(const Key('tasbeeh-count-area')));
    await tester.tap(find.byKey(const Key('tasbeeh-count-area')));
    await tester.pumpAndSettle();
    expect(store.guidedCount, 1);
    expect(find.textContaining('Could not save your change'), findsNothing);
  });

  testWidgets('maximum count fits and reports its limit', (tester) async {
    final store = SijdaStore(MemoryStorage())
      ..mode = TasbeehMode.free
      ..tasbeeh = 1000000;
    await tester.pumpWidget(SijdaApp(store: store));
    await tester.pumpAndSettle();
    await openTab(tester, 'Tasbeeh');
    expect(find.text('1000000'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await tester.tap(find.byKey(const Key('tasbeeh-count-area')));
    await tester.pumpAndSettle();
    expect(find.textContaining('Counter limit reached'), findsOneWidget);
    expect(store.tasbeeh, 1000000);
  });

  testWidgets('phone layout supports large text without overflow', (
    tester,
  ) async {
    tester.view.physicalSize = const Size(390, 844);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    tester.platformDispatcher.textScaleFactorTestValue = 1.5;
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
    await tester.pumpWidget(SijdaApp(store: SijdaStore(MemoryStorage())));
    await tester.pumpAndSettle();
    for (final tab in ['Home', 'Rakat', 'Prayer', 'Tasbeeh', 'Qaza']) {
      await openTab(tester, tab);
      expect(tester.takeException(), isNull);
    }
  });

  testWidgets(
    'strong vibration beeps fire on milestones even when audio fails or guided sound is off',
    (tester) async {
      final store = SijdaStore(MemoryStorage())..guidedCount = 33;
      final vibrationCalls = <bool>[];
      await tester.pumpWidget(
        SijdaApp(
          store: store,
          playBeep: () async {
            throw Exception('Volume 0 / audio unavailable');
          },
          vibrateAlert: ({complete = false}) async {
            vibrationCalls.add(complete);
          },
        ),
      );
      await tester.pumpAndSettle();
      await openTab(tester, 'Tasbeeh');

      // Milestone 34 fires non-complete strong vibration beep even when audio throws
      await tester.tap(find.byKey(const Key('tasbeeh-count-area')));
      await tester.pumpAndSettle();
      expect(store.guidedCount, 34);
      expect(vibrationCalls, [false]);

      // Disable guided sound beeps in dialog while leaving Strong vibration beeps on
      await tester.tap(find.text('Stage beeps: on'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Guided-stage beeps'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Save settings'));
      await tester.pumpAndSettle();
      expect(store.guidedBeep, isFalse);
      expect(store.vibrationBeep, isTrue);

      // Reaching 100 triggers completion triple-pulse vibration even with sound off
      store.guidedCount = 99;
      await tester.tap(find.byKey(const Key('tasbeeh-count-area')));
      await tester.pumpAndSettle();
      expect(store.guidedCount, 100);
      expect(vibrationCalls, [false, true]);
    },
  );

  testWidgets(
    'Tasbeeh PiP button triggers native PiP and compact PiP view renders and increments without overflow',
    (tester) async {
      var pipRequests = 0;
      final store = SijdaStore(MemoryStorage())..guidedCount = 33;
      final vibrationCalls = <bool>[];
      await tester.pumpWidget(
        SijdaApp(
          store: store,
          playBeep: () async {},
          vibrateAlert: ({complete = false}) async {
            vibrationCalls.add(complete);
          },
          enterPip: () async {
            pipRequests++;
            return true;
          },
        ),
      );
      await tester.pumpAndSettle();
      await openTab(tester, 'Tasbeeh');
      await tester.tap(find.byKey(const Key('tasbeeh-pip-button')));
      await tester.pumpAndSettle();
      expect(pipRequests, 1);

      // Render inside small PiP bounds (180x200) and verify zero overflow + increment + vibration
      tester.view.physicalSize = const Size(180, 200);
      tester.view.devicePixelRatio = 1;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      await tester.pumpWidget(
        SijdaApp(
          store: store,
          initialPipMode: true,
          playBeep: () async {},
          vibrateAlert: ({complete = false}) async {
            vibrationCalls.add(complete);
          },
        ),
      );
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('tasbeeh-pip-view')), findsOneWidget);
      expect(tester.takeException(), isNull);

      await tester.tap(find.byKey(const Key('tasbeeh-pip-tap-area')));
      await tester.pumpAndSettle();
      expect(store.guidedCount, 34);
      expect(vibrationCalls, [false]);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'Rakat tab shows prayer presets, Misbaha beads, middle Tashahhud highlight, and placement guide without overflow',
    (tester) async {
      await tester.pumpWidget(SijdaApp(store: SijdaStore(MemoryStorage())));
      await tester.pumpAndSettle();
      await openTab(tester, 'Rakat');

      await tester.ensureVisible(find.text('Dhuhr (4)'));
      await tester.tap(find.text('Dhuhr (4)'));
      await tester.pumpAndSettle();
      expect(find.text('0 / 4'), findsOneWidget);
      expect(find.text('R4'), findsOneWidget);

      await tester.ensureVisible(find.text('Record one rakat'));
      await tester.tap(find.text('Record one rakat'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Record one rakat'));
      await tester.pumpAndSettle();
      expect(find.text('2 / 4'), findsOneWidget);
      expect(find.textContaining('Middle Tashahhud'), findsOneWidget);

      await tester.ensureVisible(find.text('Placement & cues guide'));
      await tester.tap(find.text('Placement & cues guide'));
      await tester.pumpAndSettle();
      expect(find.textContaining('Flat on Mat:'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'Manual Rakat supports Turbah 2-tap Sajdah mode, Open ∞ target, and circle tap / long-press undo',
    (tester) async {
      await tester.pumpWidget(SijdaApp(store: SijdaStore(MemoryStorage())));
      await tester.pumpAndSettle();
      await openTab(tester, 'Rakat');

      await tester.ensureVisible(find.text('Open (∞)'));
      await tester.tap(find.text('Open (∞)'));
      await tester.pumpAndSettle();
      await tester.ensureVisible(find.text('2 taps = 1 rakat (by Sajdah)'));
      await tester.tap(find.text('2 taps = 1 rakat (by Sajdah)'));
      await tester.pumpAndSettle();
      expect(find.text('Sajdah 0 / 2'), findsOneWidget);

      final circle = find.byKey(const Key('manual-rakat-circle'));
      await tester.ensureVisible(circle);
      await tester.tap(circle);
      await tester.pumpAndSettle();
      expect(find.text('Sajdah 1 / 2'), findsOneWidget);
      expect(find.text('0'), findsOneWidget);

      await tester.tap(circle);
      await tester.pumpAndSettle();
      expect(find.text('Sajdah 0 / 2'), findsOneWidget);
      expect(find.text('1'), findsOneWidget);

      await tester.longPress(circle);
      await tester.pumpAndSettle();
      expect(find.text('Sajdah 1 / 2'), findsOneWidget);
      expect(find.text('0'), findsOneWidget);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'Night theme toggle persists, and Rakat completion links cleanly to 34-33-33 Tasbeeh',
    (tester) async {
      final store = SijdaStore(MemoryStorage());
      await tester.pumpWidget(SijdaApp(store: store));
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('theme-toggle-button')));
      await tester.pumpAndSettle();
      expect(store.darkTheme, isTrue);

      await openTab(tester, 'Rakat');
      await tester.ensureVisible(find.text('Record one rakat'));
      await tester.tap(find.text('Record one rakat'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Record one rakat'));
      await tester.pumpAndSettle();

      final toTasbeeh = find.byKey(const Key('continue-to-tasbeeh'));
      await tester.ensureVisible(toTasbeeh);
      await tester.tap(toTasbeeh);
      await tester.pumpAndSettle();
      expect(find.text('Tasbeeh Counter'), findsOneWidget);
      expect(find.textContaining('Allahu Akbar'), findsOneWidget);

      await tester.tap(find.byKey(const Key('tasbeeh-count-area')));
      await tester.pumpAndSettle();
      expect(store.guidedCount, 1);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'Language selector switches RTL Arabic and Turkish UI cleanly and persists',
    (tester) async {
      final store = SijdaStore(MemoryStorage());
      await tester.pumpWidget(SijdaApp(store: store));
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('language-toggle-button')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('العربية').last);
      await tester.pumpAndSettle();

      expect(store.language, 'ar');
      expect(find.text('الرئيسية'), findsOneWidget);
      expect(find.text('الركعات'), findsOneWidget);
      expect(
        Directionality.of(tester.element(find.text('الرئيسية'))),
        TextDirection.rtl,
      );

      await tester.tap(find.byKey(const Key('language-toggle-button')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Türkçe').last);
      await tester.pumpAndSettle();

      expect(store.language, 'tr');
      expect(find.text('Ana Sayfa'), findsOneWidget);
      expect(
        Directionality.of(tester.element(find.text('Ana Sayfa'))),
        TextDirection.ltr,
      );
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'Prayer tab computes offline times, updates Qibla dial from compass stream, and saves city settings',
    (tester) async {
      final store = SijdaStore(MemoryStorage());
      final compassController = StreamController<CompassSample>();
      addTearDown(compassController.close);

      await tester.pumpWidget(
        SijdaApp(
          store: store,
          compassStream: compassController.stream,
          prayerClock: () => DateTime(2026, 5, 10, 10, 0),
        ),
      );
      await tester.pumpAndSettle();

      await openTab(tester, 'Prayer');
      expect(find.text('Prayer Times & Qibla'), findsOneWidget);
      expect(find.byKey(const Key('prayer-row-dhuhr')), findsOneWidget);
      expect(find.byKey(const Key('qibla-compass-card')), findsOneWidget);

      // Change city to Dubai via settings dialog
      await tester.tap(find.byKey(const Key('prayer-settings-button')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Makkah, Saudi Arabia'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Dubai, UAE').last);
      await tester.pumpAndSettle();
      await tester.tap(find.text('Save'));
      await tester.pumpAndSettle();

      expect(store.prayerCityId, 'dubai');
      expect(find.textContaining('258° (W)'), findsOneWidget);

      // Emit live compass sample away from Qibla (~210° -> turn right toward 258°)
      compassController.add(const CompassSample(headingDegrees: 210, accuracy: 3));
      await tester.pumpAndSettle();
      expect(find.textContaining('Turn right'), findsOneWidget);
      expect(find.textContaining('Live compass active'), findsOneWidget);

      // Emit aligned heading (258° -> Facing Qibla)
      compassController.add(const CompassSample(headingDegrees: 258, accuracy: 3));
      await tester.pumpAndSettle();
      expect(find.text('Facing Qibla'), findsOneWidget);

      // Verify Hijri date, Daily Prayer Log toggles, and Reminders switch
      expect(find.byKey(const Key('hijri-date-label')), findsOneWidget);
      await tester.ensureVisible(find.byKey(const Key('log-prayer-fajr')));
      await tester.tap(find.byKey(const Key('log-prayer-fajr')));
      await tester.pumpAndSettle();
      expect(find.text("Today's prayers: 1 / 5"), findsOneWidget);

      await tester.ensureVisible(find.byKey(const Key('prayer-reminders-switch')));
      await tester.tap(find.byKey(const Key('prayer-reminders-switch')));
      await tester.pumpAndSettle();
      expect(store.prayerRemindersEnabled, isTrue);
      expect(tester.takeException(), isNull);
    },
  );
}
