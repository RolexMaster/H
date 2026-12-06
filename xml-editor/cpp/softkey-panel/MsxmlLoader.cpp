#include "stdafx.h"
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <Windows.h>
#include <comdef.h>
#include "SoftkeyNavigator.h"
#include <utility>
#include <stdexcept>
#include <vector>

#import <msxml6.dll> rename_namespace("Xml")
#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "oleaut32.lib")
// <comdef.h> selects the matching Debug/Release COM support library.

namespace softkey
{
namespace
{
std::string Text(const _bstr_t& value)
{
    const auto text = static_cast<const wchar_t*>(value);
    if (!text || !value.length()) return {};
    const UINT codepage = GetACP();
    const bool unicodePage = codepage == CP_UTF8 || codepage == 54936;
    const DWORD flags = unicodePage ? WC_ERR_INVALID_CHARS : WC_NO_BEST_FIT_CHARS;
    BOOL substituted = FALSE;
    BOOL* usedDefault = unicodePage ? nullptr : &substituted;
    const int count = WideCharToMultiByte(codepage, flags, text, value.length(), nullptr, 0, nullptr, usedDefault);
    if (!count || substituted)
        throw std::runtime_error("XML text cannot be represented in Windows ANSI code page " + std::to_string(codepage));
    std::string result(static_cast<std::size_t>(count), '\0');
    if (!WideCharToMultiByte(codepage, flags, text, value.length(), &result[0], count, nullptr, usedDefault) || substituted)
        throw std::runtime_error("XML text conversion failed");
    return result;
}

void ReadElement(const Xml::IXMLDOMNodePtr& node, NodeId parent, Document& output)
{
    if (!node || node->nodeType != Xml::NODE_ELEMENT) return;
    Attributes attributes;
    const Xml::IXMLDOMNamedNodeMapPtr map = node->attributes;
    for (Xml::IXMLDOMNodePtr attribute = map->nextNode(); attribute; attribute = map->nextNode())
    {
        // nodeValue preserves attribute whitespace. MSXML's text accessor can
        // trim it, which would make malformed targetPath values appear valid.
        attributes.emplace(Text(attribute->nodeName), Text(_bstr_t(attribute->nodeValue)));
    }
    const NodeId id = output.AddElement(parent, Text(node->nodeName), std::move(attributes));
    for (Xml::IXMLDOMNodePtr child = node->firstChild; child; child = child->nextSibling)
        ReadElement(child, id, output);
}
}

bool LoadXmlFile(const char* path, Document& output, std::string& error)
{
    error.clear();
    if (!path || !*path) { error = "XML path is empty."; return false; }
    const int count = MultiByteToWideChar(CP_ACP, MB_ERR_INVALID_CHARS, path, -1, nullptr, 0);
    if (!count) { error = "XML path is invalid in Windows ANSI code page " + std::to_string(GetACP()); return false; }
    std::vector<wchar_t> widePath(static_cast<std::size_t>(count));
    if (!MultiByteToWideChar(CP_ACP, MB_ERR_INVALID_CHARS, path, -1, widePath.data(), count))
    { error = "XML path conversion failed."; return false; }
    try
    {
        Xml::IXMLDOMDocument2Ptr xml;
        const HRESULT created = xml.CreateInstance(__uuidof(Xml::DOMDocument60), nullptr, CLSCTX_INPROC_SERVER);
        if (FAILED(created)) _com_issue_error(created);
        xml->async = VARIANT_FALSE;
        xml->validateOnParse = VARIANT_FALSE;
        xml->resolveExternals = VARIANT_FALSE;
        xml->setProperty(_bstr_t("ProhibitDTD"), _variant_t(true));
        if (xml->load(_variant_t(widePath.data())) != VARIANT_TRUE)
        {
            const Xml::IXMLDOMParseErrorPtr failure = xml->parseError;
            error = "XML load failed: " + Text(failure->reason)
                + " (line " + std::to_string(failure->line)
                + ", column " + std::to_string(failure->linepos) + ") [path=" + path + "]";
            return false;
        }
        const Xml::IXMLDOMNodePtr root = xml->documentElement;
        if (!root) { error = "XML has no root element."; return false; }
        Document loaded;
        ReadElement(root, NoNode, loaded);
        output = std::move(loaded);
        return true;
    }
    catch (const _com_error& failure)
    {
        error = "MSXML error (HRESULT " + std::to_string(failure.Error()) + ").";
        return false;
    }
    catch (const std::exception& failure)
    {
        error = failure.what();
        return false;
    }
}
}
