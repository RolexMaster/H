#include "SoftkeyNavigator.h"
#include <algorithm>
#include <stdexcept>
#include <utility>

namespace softkey
{
std::wstring Element::Attribute(const std::wstring& key) const
{
    const auto found = attributes.find(key);
    return found == attributes.end() ? std::wstring() : found->second;
}

std::wstring Element::Label() const
{
    const auto name = Attribute(L"name");
    return name.empty() ? tag : name;
}

NodeId Document::AddElement(NodeId parent, std::wstring tag, Attributes attributes)
{
    if (parent == NoNode ? root_ != NoNode : !Get(parent))
        throw std::invalid_argument("Invalid XML parent or multiple roots");

    Element element;
    element.id = elements_.size();
    element.parent = parent;
    element.tag = std::move(tag);
    element.attributes = std::move(attributes);
    const NodeId id = element.id;
    elements_.push_back(std::move(element));
    if (parent == NoNode)
        root_ = id;
    else
        elements_[parent].children.push_back(id);
    return id;
}

const Element* Document::Get(NodeId id) const
{
    return id < elements_.size() ? &elements_[id] : nullptr;
}

Navigator::Navigator(Document document) : document_(std::move(document)) {}

void Navigator::Reset(Document document)
{
    document_ = std::move(document);
    currentRole_ = currentParent_ = selected_ = NoNode;
}

bool Navigator::IsRole(NodeId id) const
{
    const auto node = document_.Get(id);
    const auto parent = node ? document_.Get(node->parent) : nullptr;
    return node && node->tag == L"RoleBtn" && parent && parent->tag == L"User";
}

bool Navigator::HasFunctions(NodeId id) const
{
    const auto node = document_.Get(id);
    if (!node) return false;
    for (const auto child : node->children)
        if (document_.Get(child)->tag == L"FuncBtn") return true;
    return false;
}

NodeId Navigator::ContainingRole(NodeId id) const
{
    while (const auto node = document_.Get(id))
    {
        if (IsRole(id)) return id;
        if (node->tag != L"FuncBtn") break;
        id = node->parent;
    }
    return NoNode;
}

bool Navigator::SelectNode(NodeId id)
{
    const auto node = document_.Get(id);
    const auto role = ContainingRole(id);
    if (!node || role == NoNode) return false;
    currentRole_ = role;
    currentParent_ = IsRole(id) ? id : node->parent;
    selected_ = id;
    return true;
}

bool Navigator::CanEnterSelected() const
{
    const auto node = document_.Get(selected_);
    return node && node->tag == L"FuncBtn" && node->parent == currentParent_
        && HasFunctions(selected_);
}

bool Navigator::EnterSelected()
{
    if (!CanEnterSelected()) return false;
    currentParent_ = selected_;
    return true;
}

bool Navigator::CanGoUp() const
{
    const auto node = document_.Get(currentParent_);
    return node && node->tag == L"FuncBtn" && currentRole_ != NoNode;
}

bool Navigator::GoUp()
{
    if (!CanGoUp()) return false;
    selected_ = currentParent_;
    currentParent_ = document_.Get(currentParent_)->parent;
    return true;
}

namespace
{
int Position(const std::wstring& text, int maximum)
{
    if (text.empty()) return 0;
    int value = 0;
    for (const wchar_t c : text)
    {
        if (c < L'0' || c > L'9') return 0;
        const int digit = c - L'0';
        if (value > (maximum - digit) / 10) return 0;
        value = value * 10 + digit;
    }
    return value >= 1 && value <= maximum ? value : 0;
}

template<std::size_t Count>
void InitializeSlots(std::array<Slot, Count>& slots, int columns)
{
    for (std::size_t i = 0; i < Count; ++i)
    {
        slots[i].pos = static_cast<int>(i) + 1;
        slots[i].row = static_cast<int>(i) / columns;
        slots[i].column = static_cast<int>(i) % columns;
    }
}

template<std::size_t Count>
void Place(std::array<Slot, Count>& slots, const Element& node,
           ButtonItem item, std::vector<PlacementIssue>& issues)
{
    const int pos = Position(node.Attribute(L"pos"), static_cast<int>(Count));
    if (!pos)
    {
        issues.push_back({node.id, L"pos must be between 1 and " + std::to_wstring(Count)});
        return;
    }
    auto& slot = slots[static_cast<std::size_t>(pos - 1)];
    if (!slot.items.empty())
        issues.push_back({node.id, L"Multiple buttons at pos " + std::to_wstring(pos)});
    slot.items.push_back(std::move(item));
}
}

Activation Navigator::ActivateFunction(NodeId id)
{
    const auto node = document_.Get(id);
    if (!node || node->tag != L"FuncBtn" || node->parent != currentParent_
        || !Position(node->Attribute(L"pos"), 49)) return Activation::Invalid;
    if (!SelectNode(id)) return Activation::Invalid;
    return EnterSelected() ? Activation::Entered : Activation::Leaf;
}

ButtonItem Navigator::Item(NodeId id) const
{
    ButtonItem item;
    item.node = id;
    item.text = document_.Get(id)->Label();
    item.selected = id == selected_;
    item.currentRole = id == currentRole_;
    item.hasChildren = HasFunctions(id);
    return item;
}

PanelView Navigator::View() const
{
    PanelView view;
    InitializeSlots(view.roles, 2);
    InitializeSlots(view.functions, 7);
    view.selected = selected_;
    view.currentRole = currentRole_;
    view.currentParent = currentParent_;
    view.canGoUp = CanGoUp();
    view.canEnterSelected = CanEnterSelected();

    for (NodeId id = 0; id < document_.Size(); ++id)
        if (IsRole(id)) Place(view.roles, *document_.Get(id), Item(id), view.issues);

    const auto parent = document_.Get(currentParent_);
    if (parent)
    {
        // Only direct children are shown. Descendants appear after entering a submenu.
        for (const auto child : parent->children)
        {
            const auto node = document_.Get(child);
            if (node->tag == L"FuncBtn") Place(view.functions, *node, Item(child), view.issues);
        }
        for (NodeId id = currentParent_; id != NoNode; id = document_.Get(id)->parent)
        {
            view.breadcrumb.push_back(id);
            if (id == currentRole_) break;
        }
        std::reverse(view.breadcrumb.begin(), view.breadcrumb.end());
    }
    return view;
}
}
