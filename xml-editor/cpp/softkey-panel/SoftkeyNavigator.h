#pragma once

#include <array>
#include <cstddef>
#include <limits>
#include <map>
#include <string>
#include <vector>

namespace softkey
{
using NodeId = std::size_t;
constexpr NodeId NoNode = (std::numeric_limits<NodeId>::max)();
using Attributes = std::map<std::wstring, std::wstring>;

struct Element
{
    NodeId id = NoNode;
    NodeId parent = NoNode;
    std::wstring tag;
    Attributes attributes;
    std::vector<NodeId> children;

    std::wstring Attribute(const std::wstring& key) const;
    std::wstring Label() const;
};

// Element IDs identify XML elements, not button positions or display names.
// A new XML load creates a new document; discard IDs from the previous load.
class Document
{
public:
    NodeId AddElement(NodeId parent, std::wstring tag, Attributes attributes = {});
    const Element* Get(NodeId id) const;
    NodeId Root() const { return root_; }
    std::size_t Size() const { return elements_.size(); }

private:
    NodeId root_ = NoNode;
    std::vector<Element> elements_;
};

struct ButtonItem
{
    NodeId node = NoNode;
    std::wstring text;
    bool selected = false;
    bool currentRole = false;
    bool hasChildren = false;
};

struct Slot
{
    int pos = 0;    // XML position, starting at 1.
    int row = 0;    // UI row and column start at 0 within each group.
    int column = 0;
    // Preserve every item if several elements share a position.
    std::vector<ButtonItem> items;
};

struct PlacementIssue
{
    NodeId node = NoNode;
    std::wstring message;
};

struct PanelView
{
    std::array<Slot, 14> roles;
    std::array<Slot, 49> functions;
    std::vector<NodeId> breadcrumb; // RoleBtn -> current function parent.
    std::vector<PlacementIssue> issues;
    NodeId selected = NoNode;
    NodeId currentRole = NoNode;
    NodeId currentParent = NoNode;
    bool canGoUp = false;
    bool canEnterSelected = false;
};

enum class Activation
{
    Invalid, // Not a function button displayed in the current panel.
    Entered, // A submenu was opened.
    Leaf     // A leaf was selected. The caller decides how to handle it.
};

class Navigator
{
public:
    explicit Navigator(Document document);
    void Reset(Document document);
    const Document& Xml() const { return document_; }

    // Also usable when a button is selected in a separate tree/grid UI.
    // Selects the button and displays its siblings; does not enter its children.
    bool SelectNode(NodeId id);
    bool EnterSelected();
    bool GoUp();

    // Optional single-click navigation: enter a submenu or report a leaf.
    Activation ActivateFunction(NodeId id);
    PanelView View() const;

private:
    bool IsRole(NodeId id) const;
    bool HasFunctions(NodeId id) const;
    NodeId ContainingRole(NodeId id) const;
    bool CanGoUp() const;
    bool CanEnterSelected() const;
    ButtonItem Item(NodeId id) const;

    Document document_;
    NodeId currentRole_ = NoNode;
    NodeId currentParent_ = NoNode;
    NodeId selected_ = NoNode;
};

// The caller must initialize COM on this thread. No COM objects escape the load.
// On failure, output is unchanged and error describes the load/parse failure.
bool LoadXmlFile(const wchar_t* path, Document& output, std::wstring& error);
}
