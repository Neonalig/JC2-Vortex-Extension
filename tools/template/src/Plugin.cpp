#include <Windows.h>
#include "JC2Logging.h"
#include "JC2Settings.h"
#include "JC2Startup.h"
#include <filesystem>

namespace
{
jc2::logging::Live logFile;

/// Returns the hotkey virtual-key code, or 0 when unbound.
inline UINT Hotkey(const wchar_t* ini)
{
    return GetPrivateProfileIntW(L"General", L"Hotkey", VK_F10, ini);
}
}

extern "C" __declspec(dllexport) void __cdecl InitializeASI()
{
    static LONG initialized{};
    if (InterlockedExchange(&initialized, 1))
        return;
    wchar_t exe[MAX_PATH];
    const DWORD length = GetModuleFileNameW(nullptr, exe, MAX_PATH);
    if (!length || length >= MAX_PATH)
        return;
    const auto root = std::filesystem::path(exe).parent_path();
    const auto ini = jc2::SettingsFile(root, "mod.id");
    logFile.Begin((root / L"PluginId.log").c_str(), jc2::logging::Enabled(ini.c_str(), L"General"));
    logFile.Write("Mod Title " MOD_VERSION " loaded.");
    if (!jc2::ScheduleStartup("PluginId::Install", [] {
        // TODO: Install gameplay callbacks and return their result. Read the key with Hotkey().
        return true;
    }))
        logFile.Write("Could not schedule startup. Check Asset Composition 0.22.0 or later.");
}
