#include <Windows.h>
#include "JC2Logging.h"
#include "JC2Settings.h"
#include "JC2Startup.h"
#include <filesystem>

namespace
{
bool Supported(const IMAGE_NT_HEADERS32& nt)
{
    return nt.Signature == IMAGE_NT_SIGNATURE && nt.FileHeader.Machine == IMAGE_FILE_MACHINE_I386 &&
        nt.FileHeader.TimeDateStamp == 0x4C1B5791 && nt.OptionalHeader.SizeOfImage == 0x10D2000;
}

bool Enabled(const wchar_t* ini)
{
    return GetPrivateProfileIntW(L"General", L"Enabled", 1, ini) != 0;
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
    const auto image = reinterpret_cast<const BYTE*>(GetModuleHandleW(nullptr));
    const auto dos = reinterpret_cast<const IMAGE_DOS_HEADER*>(image);
    const bool supported = dos && dos->e_magic == IMAGE_DOS_SIGNATURE &&
        Supported(*reinterpret_cast<const IMAGE_NT_HEADERS32*>(image + dos->e_lfanew));
    const bool enabled = Enabled(ini.c_str());
    static wchar_t logPath[MAX_PATH];
    if (jc2::logging::Enabled(ini.c_str(), L"General"))
    {
        const auto log = root / L"PluginId.log";
        wcscpy_s(logPath, log.c_str());
        DeleteFileW(log.c_str());
        jc2::logging::Write(log.c_str(), !supported ? "Mod Title " MOD_VERSION " unsupported executable." :
            enabled ? "Mod Title " MOD_VERSION " enabled." : "Mod Title " MOD_VERSION " disabled.");
    }
    if (!supported || !enabled)
        return;
    if (!jc2::ScheduleStartup("PluginId::Install", [] {
        // TODO: Install gameplay callbacks and return their result.
        return true;
    }))
        jc2::logging::Write(logPath, "Could not schedule startup. Check Asset Composition 0.9.8 or later.");
}
