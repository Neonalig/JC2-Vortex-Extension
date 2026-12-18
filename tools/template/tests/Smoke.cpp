#include "../src/Plugin.cpp"

int main()
{
    IMAGE_NT_HEADERS32 nt{};
    nt.Signature = IMAGE_NT_SIGNATURE;
    nt.FileHeader.Machine = IMAGE_FILE_MACHINE_I386;
    nt.FileHeader.TimeDateStamp = 0x4C1B5791;
    nt.OptionalHeader.SizeOfImage = 0x10D2000;
    if (!Supported(nt) || Hotkey(L".\\missing.ini") != VK_F10)
        return 1;
    ++nt.FileHeader.TimeDateStamp;
    return Supported(nt) ? 1 : 0;
}
