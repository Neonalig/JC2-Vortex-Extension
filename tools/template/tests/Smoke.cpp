#include "../src/Plugin.cpp"

int main()
{
    return Hotkey(L".\\missing.ini") == VK_F10 ? 0 : 1;
}
