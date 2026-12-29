#pragma once
// 自包含 JSON（RFC 8259）解析与序列化，零第三方依赖，C++14 可用。
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <map>
#include <sstream>
#include <stdexcept>
#include <string>
#include <vector>

namespace bg {

class Json {
public:
    enum class Type { Null, Bool, Number, String, Array, Object };

private:
    Type type_ = Type::Null;
    bool bool_ = false;
    double num_ = 0;
    std::string str_;
    std::vector<Json> arr_;
    std::map<std::string, Json> obj_;

public:
    Json() {}
    Json(std::nullptr_t) {}
    Json(bool v) : type_(Type::Bool), bool_(v) {}
    Json(int v) : type_(Type::Number), num_(static_cast<double>(v)) {}
    Json(long long v) : type_(Type::Number), num_(static_cast<double>(v)) {}
    Json(unsigned int v) : type_(Type::Number), num_(static_cast<double>(v)) {}
    Json(size_t v) : type_(Type::Number), num_(static_cast<double>(v)) {}
    Json(double v) : type_(Type::Number), num_(v) {}
    Json(const char* v) : type_(Type::String), str_(v ? v : "") {}
    Json(const std::string& v) : type_(Type::String), str_(v) {}

    static Json object() { Json j; j.type_ = Type::Object; return j; }
    static Json array() { Json j; j.type_ = Type::Array; return j; }

    Type type() const { return type_; }
    bool isNull() const { return type_ == Type::Null; }
    bool isBool() const { return type_ == Type::Bool; }
    bool isNumber() const { return type_ == Type::Number; }
    bool isString() const { return type_ == Type::String; }
    bool isArray() const { return type_ == Type::Array; }
    bool isObject() const { return type_ == Type::Object; }

    bool asBool(bool def = false) const { return isBool() ? bool_ : def; }
    double asNumber(double def = 0) const { return isNumber() ? num_ : def; }
    int asInt(int def = 0) const { return isNumber() ? static_cast<int>(num_) : def; }
    std::string asString(const std::string& def = "") const { return isString() ? str_ : def; }

    std::vector<Json>& asArray() {
        if (!isArray()) throw std::runtime_error("JSON 不是数组");
        return arr_;
    }
    const std::vector<Json>& asArray() const {
        if (!isArray()) throw std::runtime_error("JSON 不是数组");
        return arr_;
    }
    std::map<std::string, Json>& asObject() {
        if (!isObject()) throw std::runtime_error("JSON 不是对象");
        return obj_;
    }
    const std::map<std::string, Json>& asObject() const {
        if (!isObject()) throw std::runtime_error("JSON 不是对象");
        return obj_;
    }

    bool has(const std::string& key) const {
        return isObject() && obj_.find(key) != obj_.end();
    }
    Json get(const std::string& key, const Json& def = Json()) const {
        if (!isObject()) return def;
        auto it = obj_.find(key);
        return it == obj_.end() ? def : it->second;
    }
    Json& operator[](const std::string& key) {
        if (isNull()) type_ = Type::Object;
        if (!isObject()) throw std::runtime_error("JSON 不是对象");
        return obj_[key];
    }
    const Json& operator[](const std::string& key) const {
        static const Json nullValue;
        if (!isObject()) return nullValue;
        auto it = obj_.find(key);
        return it == obj_.end() ? nullValue : it->second;
    }
    Json& operator[](size_t idx) { return asArray().at(idx); }
    const Json& operator[](size_t idx) const { return asArray().at(idx); }
    size_t size() const {
        if (isArray()) return arr_.size();
        if (isObject()) return obj_.size();
        return 0;
    }
    void push_back(const Json& v) {
        if (isNull()) type_ = Type::Array;
        asArray().push_back(v);
    }

    // ---------- 解析 ----------
    static Json parse(const std::string& text) {
        Parser p(text);
        Json v = p.parseValue(0);
        p.skipWs();
        if (p.pos() != text.size()) throw std::runtime_error("JSON 尾部存在多余内容");
        return v;
    }

    // ---------- 序列化 ----------
    std::string dump() const {
        std::string out;
        dumpTo(out, 0, -1);
        return out;
    }
    std::string dumpPretty(int indent = 2) const {
        std::string out;
        dumpTo(out, 0, indent);
        return out;
    }

private:
    static void appendUtf8(std::string& out, uint32_t cp) {
        if (cp <= 0x7F) out.push_back(static_cast<char>(cp));
        else if (cp <= 0x7FF) {
            out.push_back(static_cast<char>(0xC0 | (cp >> 6)));
            out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
        } else if (cp <= 0xFFFF) {
            out.push_back(static_cast<char>(0xE0 | (cp >> 12)));
            out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
            out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
        } else {
            out.push_back(static_cast<char>(0xF0 | (cp >> 18)));
            out.push_back(static_cast<char>(0x80 | ((cp >> 12) & 0x3F)));
            out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
            out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
        }
    }

    static void escapeString(const std::string& s, std::string& out) {
        out.push_back('"');
        for (unsigned char c : s) {
            switch (c) {
            case '"': out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\b': out += "\\b"; break;
            case '\f': out += "\\f"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (c < 0x20) {
                    char buf[8];
                    std::snprintf(buf, sizeof(buf), "\\u%04x", static_cast<unsigned>(c));
                    out += buf;
                } else out.push_back(static_cast<char>(c));
            }
        }
        out.push_back('"');
    }

    void dumpTo(std::string& out, int level, int indent) const {
        switch (type_) {
        case Type::Null: out += "null"; break;
        case Type::Bool: out += bool_ ? "true" : "false"; break;
        case Type::Number: {
            char buf[64];
            if (std::fabs(num_ - std::round(num_)) < 1e-9 && std::fabs(num_) < 9e15) {
                std::snprintf(buf, sizeof(buf), "%lld", static_cast<long long>(std::round(num_)));
            } else {
                std::snprintf(buf, sizeof(buf), "%.15g", num_);
            }
            out += buf;
            break;
        }
        case Type::String: escapeString(str_, out); break;
        case Type::Array: {
            out.push_back('[');
            for (size_t i = 0; i < arr_.size(); ++i) {
                if (i) out.push_back(',');
                if (indent > 0) { out.push_back('\n'); out.append(static_cast<size_t>((level + 1) * indent), ' '); }
                arr_[i].dumpTo(out, level + 1, indent);
            }
            if (!arr_.empty() && indent > 0) { out.push_back('\n'); out.append(static_cast<size_t>(level * indent), ' '); }
            out.push_back(']');
            break;
        }
        case Type::Object: {
            out.push_back('{');
            bool first = true;
            for (const auto& kv : obj_) {
                if (!first) out.push_back(',');
                first = false;
                if (indent > 0) { out.push_back('\n'); out.append(static_cast<size_t>((level + 1) * indent), ' '); }
                escapeString(kv.first, out);
                out.push_back(':');
                if (indent > 0) out.push_back(' ');
                kv.second.dumpTo(out, level + 1, indent);
            }
            if (!obj_.empty() && indent > 0) { out.push_back('\n'); out.append(static_cast<size_t>(level * indent), ' '); }
            out.push_back('}');
            break;
        }
        }
    }

    class Parser {
    public:
        explicit Parser(const std::string& s) : s_(s) {}
        size_t pos() const { return i_; }
        void skipWs() {
            while (i_ < s_.size() && (s_[i_] == ' ' || s_[i_] == '\t' || s_[i_] == '\r' || s_[i_] == '\n')) ++i_;
        }
        Json parseValue(int depth) {
            if (depth > 64) throw std::runtime_error("JSON 嵌套过深");
            skipWs();
            if (i_ >= s_.size()) throw std::runtime_error("JSON 意外结束");
            char c = s_[i_];
            if (c == '{') return parseObject(depth + 1);
            if (c == '[') return parseArray(depth + 1);
            if (c == '"') return Json(parseString());
            if (c == 't') return parseLiteral("true", Json(true));
            if (c == 'f') return parseLiteral("false", Json(false));
            if (c == 'n') return parseLiteral("null", Json());
            if (c == '-' || (c >= '0' && c <= '9')) return parseNumber();
            throw std::runtime_error("JSON 非法字符");
        }
    private:
        const std::string& s_;
        size_t i_ = 0;
        Json parseLiteral(const char* lit, const Json& v) {
            size_t len = std::string(lit).size();
            if (s_.compare(i_, len, lit) != 0) throw std::runtime_error("JSON 字面量错误");
            i_ += len;
            return v;
        }
        uint32_t parseHex4() {
            if (i_ + 4 > s_.size()) throw std::runtime_error("JSON \\u 转义不完整");
            uint32_t v = 0;
            for (int k = 0; k < 4; ++k) {
                char c = s_[i_++];
                v <<= 4;
                if (c >= '0' && c <= '9') v |= static_cast<uint32_t>(c - '0');
                else if (c >= 'a' && c <= 'f') v |= static_cast<uint32_t>(c - 'a' + 10);
                else if (c >= 'A' && c <= 'F') v |= static_cast<uint32_t>(c - 'A' + 10);
                else throw std::runtime_error("JSON \\u 转义非法");
            }
            return v;
        }
        std::string parseString() {
            if (s_[i_] != '"') throw std::runtime_error("JSON 字符串缺少引号");
            ++i_;
            std::string out;
            while (i_ < s_.size()) {
                unsigned char c = static_cast<unsigned char>(s_[i_++]);
                if (c == '"') return out;
                if (c < 0x20) throw std::runtime_error("JSON 字符串含未转义控制字符");
                if (c != '\\') { out.push_back(static_cast<char>(c)); continue; }
                if (i_ >= s_.size()) throw std::runtime_error("JSON 转义意外结束");
                char e = s_[i_++];
                switch (e) {
                case '"': out.push_back('"'); break;
                case '\\': out.push_back('\\'); break;
                case '/': out.push_back('/'); break;
                case 'b': out.push_back('\b'); break;
                case 'f': out.push_back('\f'); break;
                case 'n': out.push_back('\n'); break;
                case 'r': out.push_back('\r'); break;
                case 't': out.push_back('\t'); break;
                case 'u': {
                    uint32_t cp = parseHex4();
                    if (cp >= 0xD800 && cp <= 0xDBFF && i_ + 2 <= s_.size() && s_[i_] == '\\' && s_[i_ + 1] == 'u') {
                        i_ += 2;
                        uint32_t low = parseHex4();
                        if (low >= 0xDC00 && low <= 0xDFFF) {
                            cp = 0x10000 + ((cp - 0xD800) << 10) + (low - 0xDC00);
                        }
                    }
                    appendUtf8(out, cp);
                    break;
                }
                default: throw std::runtime_error("JSON 非法转义");
                }
            }
            throw std::runtime_error("JSON 字符串未闭合");
        }
        Json parseNumber() {
            size_t start = i_;
            if (s_[i_] == '-') ++i_;
            if (i_ >= s_.size()) throw std::runtime_error("JSON 数字错误");
            if (s_[i_] == '0') ++i_;
            else if (s_[i_] >= '1' && s_[i_] <= '9') {
                while (i_ < s_.size() && s_[i_] >= '0' && s_[i_] <= '9') ++i_;
            } else throw std::runtime_error("JSON 数字错误");
            if (i_ < s_.size() && s_[i_] == '.') {
                ++i_;
                if (i_ >= s_.size() || s_[i_] < '0' || s_[i_] > '9') throw std::runtime_error("JSON 小数错误");
                while (i_ < s_.size() && s_[i_] >= '0' && s_[i_] <= '9') ++i_;
            }
            if (i_ < s_.size() && (s_[i_] == 'e' || s_[i_] == 'E')) {
                ++i_;
                if (i_ < s_.size() && (s_[i_] == '+' || s_[i_] == '-')) ++i_;
                if (i_ >= s_.size() || s_[i_] < '0' || s_[i_] > '9') throw std::runtime_error("JSON 指数错误");
                while (i_ < s_.size() && s_[i_] >= '0' && s_[i_] <= '9') ++i_;
            }
            return Json(std::stod(s_.substr(start, i_ - start)));
        }
        Json parseArray(int depth) {
            ++i_; // [
            Json arr = Json::array();
            skipWs();
            if (i_ < s_.size() && s_[i_] == ']') { ++i_; return arr; }
            while (true) {
                arr.push_back(parseValue(depth));
                skipWs();
                if (i_ >= s_.size()) throw std::runtime_error("JSON 数组未闭合");
                if (s_[i_] == ']') { ++i_; return arr; }
                if (s_[i_] != ',') throw std::runtime_error("JSON 数组缺少逗号");
                ++i_;
            }
        }
        Json parseObject(int depth) {
            ++i_; // {
            Json obj = Json::object();
            skipWs();
            if (i_ < s_.size() && s_[i_] == '}') { ++i_; return obj; }
            while (true) {
                skipWs();
                std::string key = parseString();
                skipWs();
                if (i_ >= s_.size() || s_[i_] != ':') throw std::runtime_error("JSON 对象缺少冒号");
                ++i_;
                obj[key] = parseValue(depth);
                skipWs();
                if (i_ >= s_.size()) throw std::runtime_error("JSON 对象未闭合");
                if (s_[i_] == '}') { ++i_; return obj; }
                if (s_[i_] != ',') throw std::runtime_error("JSON 对象缺少逗号");
                ++i_;
            }
        }
    };
};

} // namespace bg
