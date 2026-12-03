#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
#include <Windows.h>
#include <comdef.h>
#include "SoftkeyNavigator.h"
#include <utility>

#import <msxml6.dll> rename_namespace("Xml")
#pragma comment(lib, "ole32.lib")
#pragma comment(lib, "oleaut32.lib")
#pragma comment(lib, "comsuppw.lib")

namespace softkey
{
namespace
{
std::wstring Text(const _bstr_t& value)
{
    const auto text = static_cast<const wchar_t*>(value);
    return text ? std::wstring(text, value.length()) : std::wstring();
}

void ReadElement(const Xml::IXMLDOMNodePtr& node, NodeId parent, Document& output)
{
    if (!node || node->nodeType != Xml::NODE_ELEMENT) return;
    Attributes attributes;
    const Xml::IXMLDOMNamedNodeMapPtr map = node->attributes;
    for (Xml::IXMLDOMNodePtr attribute = map->nextNode(); attribute; attribute = map->nextNode())
    {
        attributes.emplace(Text(attribute->nodeName), Text(attribute->text));
    }
    const NodeId id = output.AddElement(parent, Text(node->nodeName), std::move(attributes));
    for (Xml::IXMLDOMNodePtr child = node->firstChild; child; child = child->nextSibling)
        ReadElement(child, id, output);
}
}

bool LoadXmlFile(const wchar_t* path, Document& output, std::wstring& error)
{
    error.clear();
    if (!path || !*path) { error = L"XML path is empty."; return false; }
    try
    {
        Xml::IXMLDOMDocument2Ptr xml;
        const HRESULT created = xml.CreateInstance(__uuidof(Xml::DOMDocument60), nullptr, CLSCTX_INPROC_SERVER);
        if (FAILED(created)) _com_issue_error(created);
        xml->async = VARIANT_FALSE;
        xml->validateOnParse = VARIANT_FALSE;
        xml->resolveExternals = VARIANT_FALSE;
        xml->setProperty(L"ProhibitDTD", _variant_t(true));
        if (xml->load(_variant_t(path)) != VARIANT_TRUE)
        {
            const Xml::IXMLDOMParseErrorPtr failure = xml->parseError;
            error = L"XML load failed: " + Text(failure->reason)
                + L" (line " + std::to_wstring(failure->line)
                + L", column " + std::to_wstring(failure->linepos) + L")";
            return false;
        }
        const Xml::IXMLDOMNodePtr root = xml->documentElement;
        if (!root) { error = L"XML has no root element."; return false; }
        Document loaded;
        ReadElement(root, NoNode, loaded);
        output = std::move(loaded);
        return true;
    }
    catch (const _com_error& failure)
    {
        error = L"MSXML error: " + Text(_bstr_t(failure.ErrorMessage()));
        return false;
    }
}
}
