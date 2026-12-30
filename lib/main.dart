import 'package:flutter/material.dart';

import 'src/app.dart';
import 'src/compass_service.dart';
import 'src/l10n.dart';
import 'src/store.dart';
import 'src/tasbeeh_page.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const SijdaApp());
}

class SijdaApp extends StatefulWidget {
  const SijdaApp({
    super.key,
    this.store,
    this.playBeep,
    this.vibrateAlert,
    this.enterPip,
    this.initialPipMode = false,
    this.compassStream,
    this.prayerClock,
  });

  final SijdaStore? store;
  final Future<void> Function()? playBeep;
  final VibrateAlertCallback? vibrateAlert;
  final Future<bool> Function()? enterPip;
  final bool initialPipMode;
  final Stream<CompassSample>? compassStream;
  final DateTime Function()? prayerClock;

  @override
  State<SijdaApp> createState() => _SijdaAppState();
}

class _SijdaAppState extends State<SijdaApp> {
  late final Future<SijdaStore> _store = widget.store == null
      ? SijdaStore.load()
      : Future.value(widget.store);

  @override
  Widget build(BuildContext context) {
    final lightTheme = ThemeData(
      colorScheme: ColorScheme.fromSeed(
        seedColor: const Color(0xFF0F4C3A),
        primary: const Color(0xFF0F4C3A),
        secondary: const Color(0xFFC5A059),
        surface: const Color(0xFFFBF9F5),
      ),
      scaffoldBackgroundColor: const Color(0xFFFBF9F5),
      useMaterial3: true,
      appBarTheme: const AppBarTheme(
        backgroundColor: Color(0xFFFBF9F5),
        foregroundColor: Color(0xFF0F4C3A),
        elevation: 0,
        centerTitle: true,
        titleTextStyle: TextStyle(
          color: Color(0xFF0F4C3A),
          fontSize: 20,
          fontWeight: FontWeight.w700,
          letterSpacing: 0.5,
        ),
      ),
      cardTheme: CardThemeData(
        color: Colors.white,
        elevation: 0,
        margin: const EdgeInsets.symmetric(vertical: 6),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: const BorderSide(color: Color(0xFFEBE6DC), width: 1),
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          backgroundColor: const Color(0xFF0F4C3A),
          foregroundColor: Colors.white,
          padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 14),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14),
          ),
          elevation: 0,
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: Colors.white,
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: Color(0xFFEBE6DC)),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: Color(0xFFEBE6DC)),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: Color(0xFF0F4C3A), width: 1.5),
        ),
      ),
    );
    final nightTheme = ThemeData(
      colorScheme: ColorScheme.fromSeed(
        seedColor: const Color(0xFF0F4C3A),
        brightness: Brightness.dark,
        primary: const Color(0xFF4ADE80),
        secondary: const Color(0xFFE5C378),
        surface: const Color(0xFF0A1410),
      ),
      scaffoldBackgroundColor: const Color(0xFF0A1410),
      useMaterial3: true,
      appBarTheme: const AppBarTheme(
        backgroundColor: Color(0xFF0A1410),
        foregroundColor: Color(0xFFE8F3EE),
        elevation: 0,
        centerTitle: true,
        titleTextStyle: TextStyle(
          color: Color(0xFFE8F3EE),
          fontSize: 20,
          fontWeight: FontWeight.w700,
          letterSpacing: 0.5,
        ),
      ),
      cardTheme: CardThemeData(
        color: const Color(0xFF11221B),
        elevation: 0,
        margin: const EdgeInsets.symmetric(vertical: 6),
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(16),
          side: const BorderSide(color: Color(0xFF1E3A2F), width: 1),
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          backgroundColor: const Color(0xFF165B47),
          foregroundColor: Colors.white,
          padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 14),
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(14),
          ),
          elevation: 0,
        ),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: const Color(0xFF11221B),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: Color(0xFF1E3A2F)),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: Color(0xFF1E3A2F)),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(12),
          borderSide: const BorderSide(color: Color(0xFFE5C378), width: 1.5),
        ),
      ),
    );
    return FutureBuilder<SijdaStore>(
      future: _store,
      builder: (context, snapshot) {
        if (snapshot.hasError) {
          return MaterialApp(
            title: 'Sajdah',
            debugShowCheckedModeBanner: false,
            theme: lightTheme,
            home: Scaffold(
              body: SafeArea(
                child: Center(
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Text(
                      'Your saved data could not be opened. Please restart '
                      'Sajdah. Your data has not been overwritten.\n\n'
                      '${snapshot.error}',
                    ),
                  ),
                ),
              ),
            ),
          );
        }
        if (!snapshot.hasData) {
          return MaterialApp(
            title: 'Sajdah',
            debugShowCheckedModeBanner: false,
            theme: lightTheme,
            home: const Scaffold(
              body: Center(child: CircularProgressIndicator()),
            ),
          );
        }
        final store = snapshot.data!;
        return ListenableBuilder(
          listenable: store,
          builder: (context, _) {
            final l10n = SijdaL10n(store.language);
            return MaterialApp(
              title: l10n.t('appTitle'),
              debugShowCheckedModeBanner: false,
              theme: lightTheme,
              darkTheme: nightTheme,
              themeMode: store.darkTheme ? ThemeMode.dark : ThemeMode.light,
              builder: (context, child) => Directionality(
                textDirection: l10n.isRtl
                    ? TextDirection.rtl
                    : TextDirection.ltr,
                child: child ?? const SizedBox.shrink(),
              ),
              home: SijdaHome(
                store: store,
                playBeep: widget.playBeep,
                vibrateAlert: widget.vibrateAlert,
                enterPip: widget.enterPip,
                initialPipMode: widget.initialPipMode,
                compassStream: widget.compassStream,
                prayerClock: widget.prayerClock,
              ),
            );
          },
        );
      },
    );
  }
}
